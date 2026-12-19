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
import { createAppValidationPipe } from "../src/common/pipes/app-validation.pipe.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { RequisitionsController } from "../src/modules/procurement/requisitions.controller.js";
import { RequisitionsService } from "../src/modules/procurement/requisitions.service.js";
import { CreateRequisitionDto } from "../src/modules/procurement/dto/create-requisition.dto.js";
import { CreateRequisitionItemDto } from "../src/modules/procurement/dto/create-requisition-item.dto.js";
import { ListRequisitionsQueryDto } from "../src/modules/procurement/dto/list-requisitions-query.dto.js";
import { UpdateRequisitionItemDto } from "../src/modules/procurement/dto/update-requisition-item.dto.js";
import { PrismaService } from "../src/prisma/prisma.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-requisition-api-tests-32-characters",
  JWT_REFRESH_SECRET: "refresh-secret-for-requisition-api-tests-32-characters",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

type TestRole = keyof typeof DEFAULT_ROLE_PERMISSIONS;
type ServiceCall = { method: string; args: unknown[] };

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

const serviceCalls: ServiceCall[] = [];
const serviceStub = {
  create: async (requesterId: bigint, dto: unknown) => {
    serviceCalls.push({ method: "create", args: [requesterId, dto] });
    return { id: "101", requesterId: requesterId.toString(), status: "draft" };
  },
  createDraft: async (requesterId: bigint) => {
    serviceCalls.push({ method: "createDraft", args: [requesterId] });
    return {
      id: "102",
      requesterId: requesterId.toString(),
      status: "draft",
      items: [],
    };
  },
  addItem: async (requisitionId: bigint, requesterId: bigint, dto: unknown) => {
    serviceCalls.push({
      method: "addItem",
      args: [requisitionId, requesterId, dto],
    });
    return {
      id: requisitionId.toString(),
      status: "draft",
      items: [{ id: "501" }],
    };
  },
  updateItem: async (
    requisitionId: bigint,
    itemId: bigint,
    requesterId: bigint,
    dto: unknown,
  ) => {
    serviceCalls.push({
      method: "updateItem",
      args: [requisitionId, itemId, requesterId, dto],
    });
    return {
      id: requisitionId.toString(),
      status: "draft",
      items: [{ id: itemId.toString(), quantity: 8 }],
    };
  },
  removeItem: async (
    requisitionId: bigint,
    itemId: bigint,
    requesterId: bigint,
  ) => {
    serviceCalls.push({
      method: "removeItem",
      args: [requisitionId, itemId, requesterId],
    });
    return { id: requisitionId.toString(), status: "draft", items: [] };
  },
  submit: async (requisitionId: bigint, requesterId: bigint) => {
    serviceCalls.push({ method: "submit", args: [requisitionId, requesterId] });
    return { id: requisitionId.toString(), status: "submitted" };
  },
  cancel: async (requisitionId: bigint, requesterId: bigint) => {
    serviceCalls.push({ method: "cancel", args: [requisitionId, requesterId] });
    return { id: requisitionId.toString(), status: "cancelled" };
  },
  findAll: async (query: unknown, requesterId?: bigint) => {
    serviceCalls.push({ method: "findAll", args: [query, requesterId] });
    return {
      data: [],
      meta: {
        page: 1,
        pageSize: 20,
        totalItems: 0,
        totalPages: 0,
        sortBy: "createdAt",
        sortOrder: "desc",
      },
    };
  },
  findOne: async (requisitionId: bigint, requesterId?: bigint) => {
    serviceCalls.push({
      method: "findOne",
      args: [requisitionId, requesterId],
    });
    return {
      id: requisitionId.toString(),
      requesterId: requesterId?.toString(),
      status: "draft",
    };
  },
  approve: async (requisitionId: bigint, approverId: bigint) => {
    serviceCalls.push({ method: "approve", args: [requisitionId, approverId] });
    return { id: requisitionId.toString(), status: "approved" };
  },
  reject: async (requisitionId: bigint, approverId: bigint) => {
    serviceCalls.push({ method: "reject", args: [requisitionId, approverId] });
    return { id: requisitionId.toString(), status: "rejected" };
  },
};

Inject(RequisitionsService)(RequisitionsController, undefined, 0);

// tsx/esbuild applies Nest parameter decorators but does not emit TypeScript's
// design:paramtypes metadata. Without the metadata below, the global
// ValidationPipe sees Object for DTO parameters and silently skips DTO
// validation. The production Nest build emits this metadata through tsc; define
// it explicitly here so the source-level HTTP tests exercise the same runtime
// validation behavior as the built application.
const requisitionsControllerPrototype = RequisitionsController.prototype;
const parameterTypesByMethod: Record<string, unknown[]> = {
  findAll: [ListRequisitionsQueryDto, Object],
  findOne: [BigInt, Object],
  create: [CreateRequisitionDto, Object],
  createDraft: [Object],
  addItem: [BigInt, CreateRequisitionItemDto, Object],
  updateItem: [BigInt, BigInt, UpdateRequisitionItemDto, Object],
  removeItem: [BigInt, BigInt, Object],
  submit: [BigInt, Object],
  cancel: [BigInt, Object],
  approve: [BigInt, Object],
  reject: [BigInt, Object],
};

for (const [methodName, parameterTypes] of Object.entries(
  parameterTypesByMethod,
)) {
  Reflect.defineMetadata(
    "design:paramtypes",
    parameterTypes,
    requisitionsControllerPrototype,
    methodName,
  );
}

class RequisitionsApiTestModule {}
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
})(RequisitionsApiTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;

function accessToken(userId: string): string {
  return jwt.issueAccessToken(userId, `user-${userId}@example.test`).token;
}

function toPlainDtoValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(toPlainDtoValue);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        toPlainDtoValue(nestedValue),
      ]),
    );
  }

  return value;
}

async function send(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as unknown) : null,
  };
}

const buyerToken = () => accessToken("42");
const approverToken = () => accessToken("50");
const warehouseToken = () => accessToken("51");

describe("Purchase requisition requester HTTP API", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);
    app = await NestFactory.create(RequisitionsApiTestModule, {
      logger: false,
    });
    app.useGlobalPipes(createAppValidationPipe());
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });

  after(async () => {
    await app?.close();
  });

  test("requester routes require an access token", async () => {
    for (const [method, path] of [
      ["GET", "/purchase-requisitions"],
      ["POST", "/purchase-requisitions"],
      ["POST", "/purchase-requisitions/drafts"],
      ["POST", "/purchase-requisitions/12/items"],
      ["PATCH", "/purchase-requisitions/12/items/30"],
      ["DELETE", "/purchase-requisitions/12/items/30"],
      ["POST", "/purchase-requisitions/12/submit"],
      ["POST", "/purchase-requisitions/12/cancel"],
      ["GET", "/purchase-requisitions/12"],
    ]) {
      assert.equal((await send(method, path)).status, 401, `${method} ${path}`);
    }
  });

  test("buyers create a requisition using only the authenticated requester identity", async () => {
    serviceCalls.length = 0;
    const created = await send("POST", "/purchase-requisitions", {
      token: buyerToken(),
      body: { items: [{ productId: "12", quantity: 5 }] },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body, {
      id: "101",
      requesterId: "42",
      status: "draft",
    });
    assert.deepEqual(toPlainDtoValue(serviceCalls), [
      {
        method: "create",
        args: [42n, { items: [{ productId: "12", quantity: 5 }] }],
      },
    ]);

    const attemptedImpersonation = await send(
      "POST",
      "/purchase-requisitions",
      {
        token: buyerToken(),
        body: { requesterId: "50", items: [{ productId: "12", quantity: 5 }] },
      },
    );
    assert.equal(attemptedImpersonation.status, 400);
    assert.equal(serviceCalls.length, 1);
  });

  test("buyers can create an empty draft, add, update and remove lines, submit, and cancel", async () => {
    serviceCalls.length = 0;
    const token = buyerToken();
    assert.equal(
      (await send("POST", "/purchase-requisitions/drafts", { token })).status,
      201,
    );
    assert.equal(
      (
        await send("POST", "/purchase-requisitions/77/items", {
          token,
          body: { productId: "12", quantity: 3 },
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await send("PATCH", "/purchase-requisitions/77/items/501", {
          token,
          body: { quantity: 8 },
        })
      ).status,
      200,
    );
    assert.equal(
      (await send("DELETE", "/purchase-requisitions/77/items/501", { token }))
        .status,
      200,
    );
    assert.equal(
      (await send("POST", "/purchase-requisitions/77/submit", { token }))
        .status,
      200,
    );
    assert.equal(
      (await send("POST", "/purchase-requisitions/78/cancel", { token }))
        .status,
      200,
    );

    assert.deepEqual(
      serviceCalls.map(({ method }) => method),
      [
        "createDraft",
        "addItem",
        "updateItem",
        "removeItem",
        "submit",
        "cancel",
      ],
    );
    assert.deepEqual(toPlainDtoValue(serviceCalls[1]?.args), [
      77n,
      42n,
      { productId: "12", quantity: 3 },
    ]);
    assert.deepEqual(toPlainDtoValue(serviceCalls[2]?.args), [
      77n,
      501n,
      42n,
      { quantity: 8 },
    ]);
    assert.deepEqual(serviceCalls[3]?.args, [77n, 501n, 42n]);
    assert.deepEqual(serviceCalls[4]?.args, [77n, 42n]);
  });

  test("own-read and all-read permissions are translated into service row scopes", async () => {
    serviceCalls.length = 0;
    const buyerList = await send(
      "GET",
      "/purchase-requisitions?status=draft&page=2&pageSize=5",
      {
        token: buyerToken(),
      },
    );
    assert.equal(buyerList.status, 200);
    assert.equal(serviceCalls[0]?.method, "findAll");
    assert.deepEqual(serviceCalls[0]?.args[1], 42n);

    const approverList = await send(
      "GET",
      "/purchase-requisitions?status=submitted",
      {
        token: approverToken(),
      },
    );
    assert.equal(approverList.status, 200);
    assert.equal(serviceCalls[1]?.method, "findAll");
    assert.equal(serviceCalls[1]?.args[1], undefined);

    assert.equal(
      (await send("GET", "/purchase-requisitions/77", { token: buyerToken() }))
        .status,
      200,
    );
    assert.deepEqual(serviceCalls[2]?.args, [77n, 42n]);
    assert.equal(
      (
        await send("GET", "/purchase-requisitions/77", {
          token: approverToken(),
        })
      ).status,
      200,
    );
    assert.deepEqual(serviceCalls[3]?.args, [77n, undefined]);
  });

  test("invalid list filters, sort fields, and pagination are rejected", async () => {
    const token = buyerToken();
    for (const query of [
      "?status=unknown",
      "?sortBy=requesterId",
      "?sortOrder=random",
      "?page=0",
      "?pageSize=101",
    ]) {
      assert.equal(
        (await send("GET", `/purchase-requisitions${query}`, { token })).status,
        400,
        query,
      );
    }
  });

  test("quantity updates reject invalid values before reaching the service", async () => {
    serviceCalls.length = 0;
    for (const body of [
      {},
      { quantity: 0 },
      { quantity: -1 },
      { quantity: 1.5 },
      { quantity: 2_147_483_648 },
      { quantity: "not-a-number" },
      { quantity: 4, productId: "12" },
    ]) {
      assert.equal(
        (
          await send("PATCH", "/purchase-requisitions/77/items/501", {
            token: buyerToken(),
            body,
          })
        ).status,
        400,
        JSON.stringify(body),
      );
    }
    assert.equal(serviceCalls.length, 0);
  });

  test("roles without requester permissions cannot create, edit, submit, or cancel requisitions", async () => {
    serviceCalls.length = 0;
    const token = warehouseToken();
    for (const [method, path, body] of [
      [
        "POST",
        "/purchase-requisitions",
        { items: [{ productId: "12", quantity: 1 }] },
      ],
      ["POST", "/purchase-requisitions/drafts", undefined],
      [
        "POST",
        "/purchase-requisitions/77/items",
        { productId: "12", quantity: 1 },
      ],
      ["PATCH", "/purchase-requisitions/77/items/501", { quantity: 1 }],
      ["DELETE", "/purchase-requisitions/77/items/501", undefined],
      ["POST", "/purchase-requisitions/77/submit", undefined],
      ["POST", "/purchase-requisitions/77/cancel", undefined],
    ] as const) {
      assert.equal(
        (
          await send(method, path, {
            token,
            ...(body === undefined ? {} : { body }),
          })
        ).status,
        403,
      );
    }
    assert.equal(serviceCalls.length, 0);

    for (const [method, path, body] of [
      [
        "POST",
        "/purchase-requisitions",
        { items: [{ productId: "12", quantity: 1 }] },
      ],
      [
        "POST",
        "/purchase-requisitions/77/items",
        { productId: "12", quantity: 1 },
      ],
      ["PATCH", "/purchase-requisitions/77/items/501", { quantity: 2 }],
      ["DELETE", "/purchase-requisitions/77/items/501", undefined],
      ["POST", "/purchase-requisitions/77/submit", undefined],
      ["POST", "/purchase-requisitions/77/cancel", undefined],
    ] as const) {
      assert.equal(
        (
          await send(method, path, {
            token: approverToken(),
            ...(body === undefined ? {} : { body }),
          })
        ).status,
        403,
        `${method} ${path}`,
      );
    }
    assert.equal(serviceCalls.length, 0);
  });

  test("approvers cannot use requester routes to approve their own items", async () => {
    serviceCalls.length = 0;
    assert.equal(
      (
        await send("POST", "/purchase-requisitions/77/approve", {
          token: buyerToken(),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send("POST", "/purchase-requisitions/77/reject", {
          token: buyerToken(),
        })
      ).status,
      403,
    );
    assert.equal(serviceCalls.length, 0);
  });

  test("invalid requisition and item identifiers are rejected before reaching the service", async () => {
    serviceCalls.length = 0;
    assert.equal(
      (
        await send("GET", "/purchase-requisitions/not-a-number", {
          token: buyerToken(),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await send("PATCH", "/purchase-requisitions/77/items/not-a-number", {
          token: buyerToken(),
          body: { quantity: 2 },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await send("DELETE", "/purchase-requisitions/77/items/not-a-number", {
          token: buyerToken(),
        })
      ).status,
      400,
    );
    assert.equal(serviceCalls.length, 0);
  });
});
