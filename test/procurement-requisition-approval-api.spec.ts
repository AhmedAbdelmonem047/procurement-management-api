import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Inject, Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, NestFactory, Reflector } from "@nestjs/core";
import type { ConfigService } from "@nestjs/config";
import {
  DEFAULT_ROLE_PERMISSIONS,
  SystemRoles,
} from "../src/common/authorization/authorization.constants.js";
import { JwtAuthGuard } from "../src/common/authorization/jwt-auth.guard.js";
import { PermissionsGuard } from "../src/common/authorization/permissions.guard.js";
import { RolesGuard } from "../src/common/authorization/roles.guard.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { RequisitionsController } from "../src/modules/procurement/requisitions.controller.js";
import { RequisitionsService } from "../src/modules/procurement/requisitions.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-requisition-approval-http-tests-32",
  JWT_REFRESH_SECRET: "refresh-secret-for-requisition-approval-tests-32",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

type TestRole = keyof typeof DEFAULT_ROLE_PERMISSIONS;

const users = new Map<bigint, { id: bigint; email: string; roles: TestRole[] }>(
  [
    [1n, { id: 1n, email: "admin@example.test", roles: [SystemRoles.ADMIN] }],
    [42n, { id: 42n, email: "buyer@example.test", roles: [SystemRoles.BUYER] }],
    [
      50n,
      {
        id: 50n,
        email: "approver@example.test",
        roles: [SystemRoles.APPROVER],
      },
    ],
    [
      51n,
      {
        id: 51n,
        email: "warehouse@example.test",
        roles: [SystemRoles.WAREHOUSE],
      },
    ],
  ],
);

const prismaStub = {
  user: {
    findUnique: async ({ where }: { where: { id: bigint } }) => {
      const user = users.get(where.id);
      if (!user) return null;

      return {
        id: user.id,
        email: user.email,
        isActive: true,
        userRoles: user.roles.map((roleName) => ({
          role: {
            name: roleName,
            isActive: true,
            rolePermissions: DEFAULT_ROLE_PERMISSIONS[roleName].map((code) => ({
              permission: { code },
            })),
          },
        })),
      };
    },
  },
};

const serviceCalls: Array<{
  operation: "approve" | "reject";
  requisitionId: bigint;
  approverId: bigint;
}> = [];

const serviceStub = {
  approve: async (requisitionId: bigint, approverId: bigint) => {
    serviceCalls.push({ operation: "approve", requisitionId, approverId });
    return { id: requisitionId.toString(), status: "approved" };
  },
  reject: async (requisitionId: bigint, approverId: bigint) => {
    serviceCalls.push({ operation: "reject", requisitionId, approverId });
    return { id: requisitionId.toString(), status: "rejected" };
  },
};

// tsx/esbuild does not emit Nest constructor parameter metadata in this test.
Inject(RequisitionsService)(RequisitionsController, undefined, 0);

class RequisitionApprovalApiTestModule {}

Module({
  controllers: [RequisitionsController],
  providers: [
    { provide: RequisitionsService, useValue: serviceStub },
    { provide: PrismaService, useValue: prismaStub },
    {
      provide: JwtTokenService,
      useFactory: () => {
        const configService = {
          getOrThrow<T>(key: string): T {
            return config[key as keyof typeof config] as T;
          },
        };
        return new JwtTokenService(configService as unknown as ConfigService);
      },
    },
    { provide: Reflector, useFactory: () => new Reflector() },
    {
      provide: APP_GUARD,
      useFactory: (
        reflector: Reflector,
        tokenService: JwtTokenService,
        prisma: PrismaService,
      ) => new JwtAuthGuard(reflector, tokenService, prisma),
      inject: [Reflector, JwtTokenService, PrismaService],
    },
    {
      provide: APP_GUARD,
      useFactory: (reflector: Reflector) => new RolesGuard(reflector),
      inject: [Reflector],
    },
    {
      provide: APP_GUARD,
      useFactory: (reflector: Reflector) => new PermissionsGuard(reflector),
      inject: [Reflector],
    },
  ],
})(RequisitionApprovalApiTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;

function accessToken(userId: string): string {
  return jwt.issueAccessToken(userId, `user-${userId}@example.test`).token;
}

async function sendPost(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;

  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
  });
  const body = await response.json();
  return { status: response.status, body };
}

describe("Requisition approval and rejection HTTP authorization", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);
    app = await NestFactory.create(RequisitionApprovalApiTestModule, {
      logger: false,
    });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });

  after(async () => {
    await app?.close();
  });

  test("approval and rejection endpoints require an access token", async () => {
    const approve = await sendPost("/purchase-requisitions/77/approve");
    const reject = await sendPost("/purchase-requisitions/77/reject");

    assert.equal(approve.status, 401);
    assert.equal(reject.status, 401);
  });

  test("approvers can approve and reject and the authenticated actor reaches the service", async () => {
    serviceCalls.length = 0;
    const token = accessToken("50");

    const approved = await sendPost("/purchase-requisitions/77/approve", token);
    const rejected = await sendPost("/purchase-requisitions/78/reject", token);

    assert.equal(approved.status, 200);
    assert.deepEqual(approved.body, { id: "77", status: "approved" });
    assert.equal(rejected.status, 200);
    assert.deepEqual(rejected.body, { id: "78", status: "rejected" });
    assert.deepEqual(serviceCalls, [
      { operation: "approve", requisitionId: 77n, approverId: 50n },
      { operation: "reject", requisitionId: 78n, approverId: 50n },
    ]);
  });

  test("buyers and warehouse users cannot approve or reject requisitions", async () => {
    serviceCalls.length = 0;
    for (const userId of ["42", "51"]) {
      const token = accessToken(userId);
      assert.equal(
        (await sendPost("/purchase-requisitions/77/approve", token)).status,
        403,
      );
      assert.equal(
        (await sendPost("/purchase-requisitions/77/reject", token)).status,
        403,
      );
    }
    assert.equal(serviceCalls.length, 0);
  });

  test("the admin role can approve and reject requisitions", async () => {
    const token = accessToken("1");
    const approved = await sendPost("/purchase-requisitions/80/approve", token);
    const rejected = await sendPost("/purchase-requisitions/81/reject", token);

    assert.equal(approved.status, 200);
    assert.equal(rejected.status, 200);
    assert.deepEqual(serviceCalls.slice(-2), [
      { operation: "approve", requisitionId: 80n, approverId: 1n },
      { operation: "reject", requisitionId: 81n, approverId: 1n },
    ]);
  });

  test("malformed requisition identifiers are rejected before the service is called", async () => {
    serviceCalls.length = 0;
    const response = await sendPost(
      "/purchase-requisitions/not-a-bigint/approve",
      accessToken("50"),
    );

    assert.equal(response.status, 400);
    assert.equal(serviceCalls.length, 0);
  });
});
