import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Inject, Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, NestFactory, Reflector } from "@nestjs/core";
import type { ConfigService } from "@nestjs/config";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { JwtAuthGuard } from "../src/common/authorization/jwt-auth.guard.js";
import { PermissionsGuard } from "../src/common/authorization/permissions.guard.js";
import { RolesGuard } from "../src/common/authorization/roles.guard.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { SuppliersController } from "../src/modules/suppliers/suppliers.controller.js";
import { SupplierProductsController } from "../src/modules/suppliers/supplier-products.controller.js";
import { SuppliersService } from "../src/modules/suppliers/suppliers.service.js";
import { SupplierProductsService } from "../src/modules/suppliers/supplier-products.service.js";
import { CategoriesController } from "../src/modules/products/categories.controller.js";
import { ProductsController } from "../src/modules/products/products.controller.js";
import { CategoriesService } from "../src/modules/products/categories.service.js";
import { ProductsService } from "../src/modules/products/products.service.js";

const config = {
  JWT_ACCESS_SECRET:
    "access-secret-for-supplier-catalog-http-tests-at-least-32-characters",
  JWT_REFRESH_SECRET:
    "refresh-secret-for-supplier-catalog-http-tests-at-least-32-characters",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

interface DatabaseRole {
  name: string;
  isActive: boolean;
  rolePermissions: Array<{ permission: { code: string } }>;
}

interface DatabaseUser {
  id: bigint;
  email: string;
  isActive: boolean;
  userRoles: Array<{ role: DatabaseRole }>;
}

function role(
  name: string,
  permissions: string[],
  isActive = true,
): DatabaseRole {
  return {
    name,
    isActive,
    rolePermissions: permissions.map((code) => ({ permission: { code } })),
  };
}

function user(id: bigint, email: string, roles: DatabaseRole[]): DatabaseUser {
  return {
    id,
    email,
    isActive: true,
    userRoles: roles.map((entry) => ({ role: entry })),
  };
}

const databaseUsers = new Map<bigint, DatabaseUser>([
  [
    1n,
    user(1n, "admin@database.example", [
      role("admin", [
        "suppliers.read",
        "suppliers.manage",
        "catalog.read",
        "catalog.manage",
      ]),
    ]),
  ],
  [
    42n,
    user(42n, "requester@database.example", [
      role("requester", ["catalog.read"]),
    ]),
  ],
  [
    45n,
    user(45n, "catalog-manager@database.example", [
      role("catalog_manager", ["catalog.read", "catalog.manage"]),
      // The guard must ignore permissions from inactive roles.
      role("obsolete_supplier_manager", ["suppliers.manage"], false),
    ]),
  ],
  [
    46n,
    user(46n, "supplier-reader@database.example", [
      role("supplier_reader", ["suppliers.read"]),
    ]),
  ],
]);

const prismaStub = {
  user: {
    findUnique: async ({ where }: { where: { id: bigint } }) => {
      const record = databaseUsers.get(where.id);
      if (!record) return null;
      return {
        ...record,
        userRoles: record.userRoles.filter(
          ({ role: assignedRole }) => assignedRole.isActive,
        ),
      };
    },
  },
};

const page = {
  data: [],
  meta: {
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 0,
    sortBy: "name",
    sortOrder: "asc",
  },
};

let supplierCreateCalls = 0;
const suppliersStub = {
  findAll: async () => page,
  findOne: async (id: bigint) => ({
    id: id.toString(),
    name: "Nile Office Supplies",
  }),
  create: async (dto: Record<string, unknown>) => {
    supplierCreateCalls += 1;
    return { id: "101", ...dto, isActive: true };
  },
  update: async (id: bigint, dto: Record<string, unknown>) => ({
    id: id.toString(),
    ...dto,
    isActive: true,
  }),
  deactivate: async (id: bigint) => ({ id: id.toString(), isActive: false }),
  findContacts: async () => page,
  createContact: async (supplierId: bigint, dto: Record<string, unknown>) => ({
    id: "10",
    supplierId: supplierId.toString(),
    ...dto,
  }),
  updateContact: async (
    _supplierId: bigint,
    contactId: bigint,
    dto: Record<string, unknown>,
  ) => ({
    id: contactId.toString(),
    ...dto,
  }),
  deactivateContact: async (_supplierId: bigint, contactId: bigint) => ({
    id: contactId.toString(),
    isActive: false,
  }),
};

const supplierProductsStub = {
  findAll: async () => page,
  findOne: async (supplierId: bigint, productId: bigint) => ({
    supplierId: supplierId.toString(),
    productId: productId.toString(),
    supplierSku: "NILE-PAPER-A4",
    unitPrice: "125.50",
  }),
  create: async (supplierId: bigint, dto: Record<string, unknown>) => ({
    supplierId: supplierId.toString(),
    ...dto,
  }),
  update: async (
    supplierId: bigint,
    productId: bigint,
    dto: Record<string, unknown>,
  ) => ({
    supplierId: supplierId.toString(),
    productId: productId.toString(),
    ...dto,
  }),
  remove: async (supplierId: bigint, productId: bigint) => ({
    deleted: true,
    supplierId: supplierId.toString(),
    productId: productId.toString(),
  }),
};

const categoriesStub = {
  findAll: async () => page,
  findOne: async (id: bigint) => ({
    id: id.toString(),
    name: "Office Supplies",
  }),
  create: async (dto: Record<string, unknown>) => ({
    id: "4",
    ...dto,
    isActive: true,
  }),
  update: async (id: bigint, dto: Record<string, unknown>) => ({
    id: id.toString(),
    ...dto,
  }),
  archive: async (id: bigint) => ({ id: id.toString(), isActive: false }),
};

const productsStub = {
  findAll: async () => page,
  findOne: async (id: bigint) => ({ id: id.toString(), sku: "PAPER-A4-80G" }),
  create: async (dto: Record<string, unknown>) => ({
    id: "12",
    ...dto,
    isActive: true,
  }),
  update: async (id: bigint, dto: Record<string, unknown>) => ({
    id: id.toString(),
    ...dto,
  }),
  archive: async (id: bigint) => ({ id: id.toString(), isActive: false }),
};

// tsx does not emit constructor design:paramtypes; explicit parameter tokens
// keep the real controllers usable in this HTTP test module.
Inject(SuppliersService)(SuppliersController, undefined, 0);
Inject(SupplierProductsService)(SupplierProductsController, undefined, 0);
Inject(CategoriesService)(CategoriesController, undefined, 0);
Inject(ProductsService)(ProductsController, undefined, 0);

class SupplierCatalogApiTestModule {}
Module({
  controllers: [
    SuppliersController,
    SupplierProductsController,
    CategoriesController,
    ProductsController,
  ],
  providers: [
    { provide: SuppliersService, useValue: suppliersStub },
    { provide: SupplierProductsService, useValue: supplierProductsStub },
    { provide: CategoriesService, useValue: categoriesStub },
    { provide: ProductsService, useValue: productsStub },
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
    { provide: PrismaService, useValue: prismaStub },
    { provide: Reflector, useValue: new Reflector() },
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
})(SupplierCatalogApiTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;
let swaggerDocument: Record<string, any>;

function tokenFor(userId: string): string {
  return jwt.issueAccessToken(userId, "token-email-is-not-used@example.com")
    .token;
}

async function send(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (response.status >= 500) {
    throw new Error(
      `Unexpected HTTP ${response.status} for ${method} ${path}: ${JSON.stringify(parsed)}`,
    );
  }
  return { status: response.status, body: parsed };
}

describe("Supplier and catalogue API authorization", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);
    app = await NestFactory.create(SupplierCatalogApiTestModule, {
      logger: false,
    });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();

    const swaggerConfig = new DocumentBuilder()
      .setTitle("Supplier and catalogue API test")
      .setVersion("0.1.0")
      .addBearerAuth()
      .build();
    swaggerDocument = SwaggerModule.createDocument(
      app,
      swaggerConfig,
    ) as unknown as Record<string, any>;
  });

  after(async () => {
    await app?.close();
  });

  test("all supplier and catalogue endpoints require an access token", async () => {
    const responses = await Promise.all([
      send("GET", "/suppliers"),
      send("GET", "/categories"),
      send("GET", "/products"),
      send("GET", "/suppliers/1/products"),
    ]);
    assert.deepEqual(
      responses.map(({ status }) => status),
      [401, 401, 401, 401],
    );
  });

  test("supplier read and manage permissions are separate", async () => {
    const supplierReader = tokenFor("46");
    const catalogRequester = tokenFor("42");
    const catalogManagerWithInactiveSupplierRole = tokenFor("45");
    const admin = tokenFor("1");

    assert.equal((await send("GET", "/suppliers", supplierReader)).status, 200);
    assert.equal(
      (await send("GET", "/suppliers/1/contacts", supplierReader)).status,
      200,
    );
    assert.equal(
      (await send("GET", "/suppliers", catalogRequester)).status,
      403,
    );

    const beforeDeniedCreate = supplierCreateCalls;
    assert.equal(
      (
        await send("POST", "/suppliers", supplierReader, {
          name: "Nile Office Supplies",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send(
          "POST",
          "/suppliers",
          catalogManagerWithInactiveSupplierRole,
          { name: "Nile Office Supplies" },
        )
      ).status,
      403,
    );
    assert.equal(supplierCreateCalls, beforeDeniedCreate);
    assert.equal(
      (
        await send("POST", "/suppliers/1/contacts", supplierReader, {
          name: "Mona Hassan",
        })
      ).status,
      403,
    );

    const created = await send("POST", "/suppliers", admin, {
      name: "Nile Office Supplies",
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.id, "101");
    assert.equal(
      (
        await send("POST", "/suppliers/1/contacts", admin, {
          name: "Mona Hassan",
          isPrimary: true,
        })
      ).status,
      201,
    );
  });

  test("catalog read permissions allow listing but do not allow mutations", async () => {
    const requester = tokenFor("42");
    const catalogManager = tokenFor("45");

    assert.equal((await send("GET", "/categories", requester)).status, 200);
    assert.equal((await send("GET", "/products", requester)).status, 200);
    assert.equal(
      (await send("GET", "/suppliers/1/products", requester)).status,
      200,
    );

    assert.equal(
      (
        await send("POST", "/categories", requester, {
          name: "Office Supplies",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send("POST", "/products", requester, {
          sku: "PAPER-A4-80G",
          name: "A4 Copy Paper 80gsm",
          categoryId: "4",
          unitPrice: 145.75,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send("POST", "/suppliers/1/products", requester, {
          productId: "12",
          supplierSku: "NILE-PAPER-A4",
          unitPrice: 125.5,
        })
      ).status,
      403,
    );

    assert.equal(
      (
        await send("POST", "/categories", catalogManager, {
          name: "Office Supplies",
          description: "Paper and stationery.",
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await send("POST", "/products", catalogManager, {
          sku: "PAPER-A4-80G",
          name: "A4 Copy Paper 80gsm",
          categoryId: "4",
          unitPrice: 145.75,
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await send("POST", "/suppliers/1/products", catalogManager, {
          productId: "12",
          supplierSku: "NILE-PAPER-A4",
          unitPrice: 125.5,
        })
      ).status,
      201,
    );
  });

  test("Swagger exposes supplier, category, product, and supplier-offer examples", () => {
    const paths = swaggerDocument.paths;
    const supplierCreate =
      paths["/suppliers"]?.post?.requestBody?.content?.["application/json"]
        ?.examples;
    const supplierContactCreate =
      paths["/suppliers/{supplierId}/contacts"]?.post?.requestBody?.content?.[
        "application/json"
      ]?.examples;
    const categoryCreate =
      paths["/categories"]?.post?.requestBody?.content?.["application/json"]
        ?.examples;
    const productCreate =
      paths["/products"]?.post?.requestBody?.content?.["application/json"]
        ?.examples;
    const supplierOfferCreate =
      paths["/suppliers/{supplierId}/products"]?.post?.requestBody?.content?.[
        "application/json"
      ]?.examples;

    assert.ok(supplierCreate?.withPrimaryContact);
    assert.ok(supplierContactCreate?.primaryContact);
    assert.ok(categoryCreate?.officeSupplies);
    assert.ok(productCreate?.copyPaper);
    assert.ok(supplierOfferCreate?.supplierPricing);

    const supplierListExample =
      paths["/suppliers"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema?.example;
    assert.equal(supplierListExample?.meta?.page, 1);
    assert.equal(supplierListExample?.data?.[0]?.id, "1");
  });
});
