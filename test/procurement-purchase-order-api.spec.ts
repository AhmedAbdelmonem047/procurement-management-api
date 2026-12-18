import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Inject, Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, NestFactory, Reflector } from "@nestjs/core";
import type { ConfigService } from "@nestjs/config";
import { JwtAuthGuard } from "../src/common/authorization/jwt-auth.guard.js";
import {
  DEFAULT_ROLE_PERMISSIONS,
  SystemRoles,
} from "../src/common/authorization/authorization.constants.js";
import { PermissionsGuard } from "../src/common/authorization/permissions.guard.js";
import { RolesGuard } from "../src/common/authorization/roles.guard.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PurchaseOrdersController } from "../src/modules/procurement/purchase-orders.controller.js";
import { PurchaseOrdersService } from "../src/modules/procurement/purchase-orders.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-purchase-order-http-tests-32-chars",
  JWT_REFRESH_SECRET: "refresh-secret-for-purchase-order-http-tests-32-chars",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

const users = new Map<bigint, { id: bigint; email: string; roles: string[] }>([
  [
    1n,
    {
      id: 1n,
      email: "admin@example.test",
      roles: [SystemRoles.ADMIN],
    },
  ],
  [
    42n,
    {
      id: 42n,
      email: "buyer@example.test",
      roles: [SystemRoles.BUYER],
    },
  ],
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
]);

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
            rolePermissions: (
              DEFAULT_ROLE_PERMISSIONS as Record<string, readonly string[]>
            )[roleName].map((code) => ({ permission: { code } })),
          },
        })),
      };
    },
  },
};

const serviceCalls: Array<{
  operation: string;
  purchaseOrderId: bigint;
  actorId: bigint;
}> = [];
const creationCalls: Array<{
  requisitionId: bigint;
  dto: unknown;
  creatorId: bigint;
}> = [];
const serviceStub = {
  approve: async (purchaseOrderId: bigint, approverId: bigint) => {
    serviceCalls.push({
      operation: "approve",
      purchaseOrderId,
      actorId: approverId,
    });
    return { id: purchaseOrderId.toString(), status: "approved" };
  },
  reject: async (purchaseOrderId: bigint, approverId: bigint) => {
    serviceCalls.push({
      operation: "reject",
      purchaseOrderId,
      actorId: approverId,
    });
    return { id: purchaseOrderId.toString(), status: "rejected" };
  },
  submitForApproval: async (purchaseOrderId: bigint, actorId: bigint) => {
    serviceCalls.push({ operation: "submit", purchaseOrderId, actorId });
    return { id: purchaseOrderId.toString(), status: "pending_approval" };
  },
  cancel: async (purchaseOrderId: bigint, actorId: bigint) => {
    serviceCalls.push({ operation: "cancel", purchaseOrderId, actorId });
    return { id: purchaseOrderId.toString(), status: "cancelled" };
  },
  createFromApprovedRequisition: async (
    requisitionId: bigint,
    dto: unknown,
    creatorId: bigint,
  ) => {
    creationCalls.push({ requisitionId, dto, creatorId });
    return { id: "77", status: "draft" };
  },
};

// The project uses Node's built-in test runner with esbuild/tsx, which does not
// emit constructor parameter metadata. Supply the same Inject metadata Nest
// would get from a full decorator-metadata TypeScript compilation.
Inject(PurchaseOrdersService)(PurchaseOrdersController, undefined, 0);

class PurchaseOrderApiTestModule {}

Module({
  controllers: [PurchaseOrdersController],
  providers: [
    { provide: PurchaseOrdersService, useValue: serviceStub },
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
})(PurchaseOrderApiTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;

function accessToken(userId: string): string {
  return jwt.issueAccessToken(userId, `user-${userId}@example.test`).token;
}

async function sendPost(path: string, token?: string, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (payload !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const responseBody = await response.json();
  return { status: response.status, body: responseBody };
}

describe("Purchase-order authorization HTTP integration", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);
    app = await NestFactory.create(PurchaseOrderApiTestModule, {
      logger: false,
    });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });

  after(async () => {
    await app?.close();
  });

  test("purchase-order approval rejects anonymous callers with 401", async () => {
    const response = await sendPost("/purchase-orders/77/approve");
    assert.equal(response.status, 401);
  });

  test("a buyer can manage purchase orders but cannot approve or reject them", async () => {
    const token = accessToken("42");
    const submit = await sendPost(
      "/purchase-orders/77/submit-for-approval",
      token,
    );
    const cancel = await sendPost("/purchase-orders/77/cancel", token);
    const approve = await sendPost("/purchase-orders/77/approve", token);
    const reject = await sendPost("/purchase-orders/77/reject", token);

    assert.equal(submit.status, 200);
    assert.equal(cancel.status, 200);
    assert.equal(approve.status, 403);
    assert.equal(reject.status, 403);
  });

  test("an approver can approve or reject but cannot submit, cancel, or create orders", async () => {
    const token = accessToken("50");
    const submit = await sendPost(
      "/purchase-orders/77/submit-for-approval",
      token,
    );
    const cancel = await sendPost("/purchase-orders/77/cancel", token);
    const create = await sendPost(
      "/purchase-requisitions/22/purchase-orders",
      token,
      { supplierId: "3", items: [{ productId: "12", quantity: 2 }] },
    );
    const approve = await sendPost("/purchase-orders/77/approve", token);
    const reject = await sendPost("/purchase-orders/77/reject", token);

    assert.equal(submit.status, 403);
    assert.equal(cancel.status, 403);
    assert.equal(create.status, 403);
    assert.equal(approve.status, 200);
    assert.equal(reject.status, 200);
  });

  test("warehouse users cannot manage, create, or approve purchase orders", async () => {
    const token = accessToken("51");
    const submit = await sendPost(
      "/purchase-orders/77/submit-for-approval",
      token,
    );
    const cancel = await sendPost("/purchase-orders/77/cancel", token);
    const approve = await sendPost("/purchase-orders/77/approve", token);
    const create = await sendPost(
      "/purchase-requisitions/22/purchase-orders",
      token,
      { supplierId: "3", items: [{ productId: "12", quantity: 2 }] },
    );

    assert.equal(submit.status, 403);
    assert.equal(cancel.status, 403);
    assert.equal(approve.status, 403);
    assert.equal(create.status, 403);
  });

  test("the admin role can manage and approve purchase orders", async () => {
    const token = accessToken("1");
    const submit = await sendPost(
      "/purchase-orders/77/submit-for-approval",
      token,
    );
    const cancel = await sendPost("/purchase-orders/77/cancel", token);
    const approve = await sendPost("/purchase-orders/77/approve", token);

    assert.equal(submit.status, 200);
    assert.equal(cancel.status, 200);
    assert.equal(approve.status, 200);
  });

  test("purchase-order creation is buyer-protected and records the authenticated creator", async () => {
    const payload = {
      supplierId: "3",
      items: [{ productId: "12", quantity: 2 }],
    };
    const approverDenied = await sendPost(
      "/purchase-requisitions/22/purchase-orders",
      accessToken("50"),
      payload,
    );
    const warehouseDenied = await sendPost(
      "/purchase-requisitions/22/purchase-orders",
      accessToken("51"),
      payload,
    );
    assert.equal(approverDenied.status, 403);
    assert.equal(warehouseDenied.status, 403);
    assert.equal(creationCalls.length, 0);

    const created = await sendPost(
      "/purchase-requisitions/22/purchase-orders",
      accessToken("42"),
      payload,
    );
    assert.equal(created.status, 201);
    assert.deepEqual(created.body, { id: "77", status: "draft" });
    assert.deepEqual(creationCalls.at(-1), {
      requisitionId: 22n,
      dto: payload,
      creatorId: 42n,
    });
  });
});
