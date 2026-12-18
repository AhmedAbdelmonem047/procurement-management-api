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
import { GoodsReceiptsController } from "../src/modules/inventory/goods-receipts.controller.js";
import { GoodsReceiptsService } from "../src/modules/inventory/goods-receipts.service.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-goods-receipt-tests-32-chars",
  JWT_REFRESH_SECRET: "refresh-secret-for-goods-receipt-tests-32-chars",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

const users = new Map<bigint, { id: bigint; email: string; roles: string[] }>([
  [1n, { id: 1n, email: "admin@example.test", roles: [SystemRoles.ADMIN] }],
  [42n, { id: 42n, email: "buyer@example.test", roles: [SystemRoles.BUYER] }],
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

const calls: Array<{
  purchaseOrderId: bigint;
  actorId: bigint;
  idempotencyKey: string | undefined;
  dto: unknown;
}> = [];
const serviceStub = {
  submit: async (
    purchaseOrderId: bigint,
    dto: unknown,
    actorId: bigint,
    idempotencyKey: string | undefined,
  ) => {
    calls.push({ purchaseOrderId, actorId, idempotencyKey, dto });
    return {
      id: "91",
      purchaseOrderId: purchaseOrderId.toString(),
      status: "posted",
    };
  },
  findForPurchaseOrder: async (purchaseOrderId: bigint) => [
    { id: "91", purchaseOrderId: purchaseOrderId.toString(), status: "posted" },
  ],
  findOne: async (goodsReceiptId: bigint) => ({
    id: goodsReceiptId.toString(),
    status: "posted",
  }),
};

Inject(GoodsReceiptsService)(GoodsReceiptsController, undefined, 0);

class GoodsReceiptApiTestModule {}

Module({
  controllers: [GoodsReceiptsController],
  providers: [
    { provide: GoodsReceiptsService, useValue: serviceStub },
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
})(GoodsReceiptApiTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;

function accessToken(userId: string): string {
  return jwt.issueAccessToken(userId, `user-${userId}@example.test`).token;
}

async function send(
  method: "GET" | "POST",
  path: string,
  options?: { token?: string; key?: string; body?: unknown },
) {
  const headers: Record<string, string> = {};
  if (options?.token) headers.authorization = `Bearer ${options.token}`;
  if (options?.key) headers["idempotency-key"] = options.key;
  if (options?.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body:
      options?.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: await response.json() };
}

describe("Goods-receipt HTTP authorization", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);
    app = await NestFactory.create(GoodsReceiptApiTestModule, {
      logger: false,
    });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });

  after(async () => {
    await app?.close();
  });

  test("requires authentication for receipt submission", async () => {
    const response = await send("POST", "/purchase-orders/77/goods-receipts", {
      key: "receipt-http-unauthenticated",
      body: { items: [] },
    });
    assert.equal(response.status, 401);
  });

  test("warehouse users can submit and read receipts, but buyers cannot", async () => {
    const warehouseToken = accessToken("51");
    const payload = {
      items: [{ productId: "12", quantityAccepted: 4, quantityRejected: 0 }],
    };
    const submitted = await send("POST", "/purchase-orders/77/goods-receipts", {
      token: warehouseToken,
      key: "receipt-http-warehouse",
      body: payload,
    });
    const listed = await send("GET", "/purchase-orders/77/goods-receipts", {
      token: warehouseToken,
    });
    const buyerRead = await send("GET", "/goods-receipts/91", {
      token: accessToken("42"),
    });
    const buyerSubmit = await send(
      "POST",
      "/purchase-orders/77/goods-receipts",
      {
        token: accessToken("42"),
        key: "receipt-http-buyer",
        body: payload,
      },
    );

    assert.equal(submitted.status, 201);
    assert.equal(listed.status, 200);
    assert.equal(buyerRead.status, 403);
    assert.equal(buyerSubmit.status, 403);
    assert.equal(calls.at(-1)?.actorId, 51n);
    assert.equal(calls.at(-1)?.idempotencyKey, "receipt-http-warehouse");
  });
});
