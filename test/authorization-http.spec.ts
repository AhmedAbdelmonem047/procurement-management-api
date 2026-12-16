import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Controller, Get, Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, NestFactory, Reflector } from "@nestjs/core";
import type { ConfigService } from "@nestjs/config";
import { JwtAuthGuard } from "../src/common/authorization/jwt-auth.guard.js";
import {
  AnyPermissions,
  CurrentUser,
  Permissions,
  Public,
  Roles,
} from "../src/common/authorization/authorization.decorators.js";
import { PermissionsGuard } from "../src/common/authorization/permissions.guard.js";
import { RolesGuard } from "../src/common/authorization/roles.guard.js";
import type { AuthenticatedPrincipal } from "../src/common/authorization/authorization.types.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { UsersController } from "../src/modules/users/users.controller.js";

const testReflector = new Reflector();

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-http-tests-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET:
    "different-refresh-secret-for-http-tests-32-chars-minimum",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

interface DatabasePermission {
  permission: { code: string };
}

interface DatabaseRole {
  name: string;
  isActive: boolean;
  rolePermissions: DatabasePermission[];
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

function user(
  id: bigint,
  email: string,
  roles: DatabaseRole[],
  isActive = true,
): DatabaseUser {
  return {
    id,
    email,
    isActive,
    userRoles: roles.map((entry) => ({ role: entry })),
  };
}

const databaseUsers = new Map<bigint, DatabaseUser>([
  [
    42n,
    user(42n, "requester@database.example", [
      role("requester", [
        "catalog.read",
        "requisitions.create",
        "requisitions.read.own",
      ]),
    ]),
  ],
  [
    1n,
    user(1n, "admin@database.example", [
      role("admin", [
        "suppliers.read",
        "suppliers.manage",
        "catalog.read",
        "catalog.manage",
        "requisitions.create",
      ]),
    ]),
  ],
  [
    43n,
    user(
      43n,
      "inactive@database.example",
      [role("admin", ["suppliers.manage"])],
      false,
    ),
  ],
  [
    44n,
    user(44n, "limited@database.example", [
      role("requester", ["catalog.read"]),
    ]),
  ],
  [
    45n,
    user(45n, "multi-role@database.example", [
      role("requester", ["catalog.read", "requisitions.create"]),
      role("catalog_manager", ["catalog.read", "catalog.manage"]),
      role("obsolete_role", ["suppliers.manage"], false),
    ]),
  ],
]);

let databaseLookups = 0;
const prismaStub = {
  user: {
    findUnique: async ({ where }: { where: { id: bigint } }) => {
      databaseLookups += 1;
      const record = databaseUsers.get(where.id);
      if (!record) return null;

      // Mirror the active-role relation filter in JwtAuthGuard's Prisma query.
      return {
        ...record,
        userRoles: record.userRoles.filter(
          ({ role: assignedRole }) => assignedRole.isActive,
        ),
      };
    },
  },
};

class PublicControllerTestController {
  ping() {
    return { route: "class-public", permitted: true };
  }
}

class AuthorizationHttpTestController {
  publicRoute() {
    return { route: "public", permitted: true };
  }

  protectedRoute() {
    return { route: "protected", permitted: true };
  }

  profile(principal: AuthenticatedPrincipal) {
    return principal;
  }

  adminOnly() {
    return { route: "admin", permitted: true };
  }

  supplierManagement() {
    return { route: "supplier-management", permitted: true };
  }

  allPermissions() {
    return { route: "all-permissions", permitted: true };
  }

  anyRequisitionRead() {
    return { route: "any-requisition-read", permitted: true };
  }

  adminAndSupplierManagement() {
    return { route: "admin-and-supplier-management", permitted: true };
  }
}

/**
 * Apply Nest's legacy method decorators directly instead of using TypeScript
 * decorator syntax. This keeps this Node/tsx test file independent of the
 * compiler's decorator mode while exercising the same Nest metadata.
 */
function applyMethodDecorator(
  decorator: MethodDecorator,
  target: object,
  methodName: string,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, methodName);
  if (!descriptor) {
    throw new Error(`Missing method descriptor for ${methodName}`);
  }
  decorator(target, methodName, descriptor);
}

const publicControllerPrototype = PublicControllerTestController.prototype;
Controller("test-public")(PublicControllerTestController);
Public()(PublicControllerTestController);
applyMethodDecorator(Get("ping"), publicControllerPrototype, "ping");

const authorizationControllerPrototype =
  AuthorizationHttpTestController.prototype;
Controller("test-authz")(AuthorizationHttpTestController);
applyMethodDecorator(
  Get("public"),
  authorizationControllerPrototype,
  "publicRoute",
);
applyMethodDecorator(Public(), authorizationControllerPrototype, "publicRoute");
applyMethodDecorator(
  Get("protected"),
  authorizationControllerPrototype,
  "protectedRoute",
);
applyMethodDecorator(
  Get("profile"),
  authorizationControllerPrototype,
  "profile",
);
CurrentUser()(authorizationControllerPrototype, "profile", 0);
applyMethodDecorator(
  Get("admin"),
  authorizationControllerPrototype,
  "adminOnly",
);
applyMethodDecorator(
  Roles("admin"),
  authorizationControllerPrototype,
  "adminOnly",
);
applyMethodDecorator(
  Get("supplier-management"),
  authorizationControllerPrototype,
  "supplierManagement",
);
applyMethodDecorator(
  Permissions("suppliers.manage"),
  authorizationControllerPrototype,
  "supplierManagement",
);
applyMethodDecorator(
  Get("all-permissions"),
  authorizationControllerPrototype,
  "allPermissions",
);
applyMethodDecorator(
  Permissions("catalog.read", "requisitions.create"),
  authorizationControllerPrototype,
  "allPermissions",
);
applyMethodDecorator(
  Get("any-requisition-read"),
  authorizationControllerPrototype,
  "anyRequisitionRead",
);
applyMethodDecorator(
  AnyPermissions("requisitions.read.own", "requisitions.read.all"),
  authorizationControllerPrototype,
  "anyRequisitionRead",
);
applyMethodDecorator(
  Get("admin-and-supplier-management"),
  authorizationControllerPrototype,
  "adminAndSupplierManagement",
);
applyMethodDecorator(
  Roles("admin"),
  authorizationControllerPrototype,
  "adminAndSupplierManagement",
);
applyMethodDecorator(
  Permissions("suppliers.manage"),
  authorizationControllerPrototype,
  "adminAndSupplierManagement",
);

class AuthorizationHttpTestModule {}

Module({
  controllers: [
    AuthorizationHttpTestController,
    PublicControllerTestController,
    UsersController,
  ],
  providers: [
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
    // tsx/esbuild does not emit Nest's design:paramtypes metadata. Construct
    // the global guards explicitly so their dependencies are injected using
    // explicit provider tokens instead of relying on constructor metadata.
    { provide: Reflector, useValue: testReflector },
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
})(AuthorizationHttpTestModule);

let app: INestApplication;
let baseUrl: string;
let jwt: JwtTokenService;

async function sendGet(path: string, authorization?: string) {
  const headers: Record<string, string> = {};
  if (authorization !== undefined) headers.authorization = authorization;

  const response = await fetch(`${baseUrl}${path}`, { headers });
  const body = (await response.json()) as Record<string, unknown>;
  if (response.status >= 500) {
    throw new Error(
      `Unexpected HTTP ${response.status} for GET ${path}: ${JSON.stringify(body)}`,
    );
  }
  return { status: response.status, body };
}

function accessToken(
  userId: string,
  email = "stale-token@example.com",
): string {
  return jwt.issueAccessToken(userId, email).token;
}

describe("Authentication and authorization HTTP integration", () => {
  before(async () => {
    const configService = {
      getOrThrow<T>(key: string): T {
        return config[key as keyof typeof config] as T;
      },
    };
    jwt = new JwtTokenService(configService as unknown as ConfigService);

    app = await NestFactory.create(AuthorizationHttpTestModule, {
      logger: false,
    });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });

  after(async () => {
    await app?.close();
  });

  test("public routes are accessible without a token and skip database lookups", async () => {
    const beforeLookups = databaseLookups;
    const response = await sendGet("/test-authz/public");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { route: "public", permitted: true });
    assert.equal(databaseLookups, beforeLookups);

    const classPublic = await sendGet("/test-public/ping");
    assert.equal(classPublic.status, 200);
    assert.deepEqual(classPublic.body, {
      route: "class-public",
      permitted: true,
    });
    assert.equal(databaseLookups, beforeLookups);
  });

  test("protected routes reject missing, malformed, Basic, and refresh credentials with 401", async () => {
    const missing = await sendGet("/test-authz/protected");
    const missingCurrentUser = await sendGet("/users/me");
    const malformed = await sendGet(
      "/test-authz/protected",
      "Bearer not-a-jwt",
    );
    const basic = await sendGet("/test-authz/protected", "Basic abc123");
    const refresh = jwt.issueRefreshToken("42").token;
    const refreshAsAccess = await sendGet(
      "/test-authz/protected",
      `Bearer ${refresh}`,
    );

    for (const response of [
      missing,
      missingCurrentUser,
      malformed,
      basic,
      refreshAsAccess,
    ]) {
      assert.equal(response.status, 401);
    }
  });

  test("unknown and inactive users are rejected even when their JWT signature is valid", async () => {
    const deleted = await sendGet("/users/me", `Bearer ${accessToken("999")}`);
    const inactive = await sendGet("/users/me", `Bearer ${accessToken("43")}`);

    assert.equal(deleted.status, 401);
    assert.equal(inactive.status, 401);
  });

  test("a valid access token reaches a protected route and returns database-backed identity", async () => {
    const response = await sendGet("/users/me", `Bearer ${accessToken("42")}`);

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      id: "42",
      email: "requester@database.example",
      roles: ["requester"],
      permissions: [
        "catalog.read",
        "requisitions.create",
        "requisitions.read.own",
      ],
    });
  });

  test("role failures return 403 while an allowed role receives 200", async () => {
    const requesterDenied = await sendGet(
      "/test-authz/admin",
      `Bearer ${accessToken("42")}`,
    );
    const adminAllowed = await sendGet(
      "/test-authz/admin",
      `Bearer ${accessToken("1")}`,
    );

    assert.equal(requesterDenied.status, 403);
    assert.equal(adminAllowed.status, 200);
  });

  test("permission failures return 403 and granted permissions receive 200", async () => {
    const requesterDenied = await sendGet(
      "/test-authz/supplier-management",
      `Bearer ${accessToken("42")}`,
    );
    const adminAllowed = await sendGet(
      "/test-authz/supplier-management",
      `Bearer ${accessToken("1")}`,
    );

    assert.equal(requesterDenied.status, 403);
    assert.equal(adminAllowed.status, 200);
  });

  test("all-required permission policy rejects partial grants", async () => {
    const limited = await sendGet(
      "/test-authz/all-permissions",
      `Bearer ${accessToken("44")}`,
    );
    const requester = await sendGet(
      "/test-authz/all-permissions",
      `Bearer ${accessToken("42")}`,
    );
    const admin = await sendGet(
      "/test-authz/all-permissions",
      `Bearer ${accessToken("1")}`,
    );

    assert.equal(limited.status, 403);
    assert.equal(requester.status, 200);
    assert.equal(admin.status, 200);
  });

  test("any-required permission policy permits one matching grant and rejects none", async () => {
    const requester = await sendGet(
      "/test-authz/any-requisition-read",
      `Bearer ${accessToken("42")}`,
    );
    const limited = await sendGet(
      "/test-authz/any-requisition-read",
      `Bearer ${accessToken("44")}`,
    );

    assert.equal(requester.status, 200);
    assert.equal(limited.status, 403);
  });

  test("role and permission requirements are both enforced", async () => {
    const requester = await sendGet(
      "/test-authz/admin-and-supplier-management",
      `Bearer ${accessToken("42")}`,
    );
    const admin = await sendGet(
      "/test-authz/admin-and-supplier-management",
      `Bearer ${accessToken("1")}`,
    );

    assert.equal(requester.status, 403);
    assert.equal(admin.status, 200);
  });

  test("database role and permission updates take effect without reissuing the JWT", async () => {
    const token = accessToken("42");

    const beforeGrant = await sendGet(
      "/test-authz/supplier-management",
      `Bearer ${token}`,
    );
    assert.equal(beforeGrant.status, 403);

    try {
      databaseUsers.set(
        42n,
        user(42n, "requester@database.example", [
          role("requester", ["suppliers.manage"]),
        ]),
      );

      const afterGrant = await sendGet(
        "/test-authz/supplier-management",
        `Bearer ${token}`,
      );
      assert.equal(afterGrant.status, 200);

      databaseUsers.set(
        42n,
        user(42n, "requester@database.example", [
          role("requester", ["catalog.read"]),
        ]),
      );
      const afterRevocation = await sendGet(
        "/test-authz/supplier-management",
        `Bearer ${token}`,
      );
      assert.equal(afterRevocation.status, 403);
    } finally {
      // Restore the fixture so the test leaves no state for following tests.
      databaseUsers.set(
        42n,
        user(42n, "requester@database.example", [
          role("requester", [
            "catalog.read",
            "requisitions.create",
            "requisitions.read.own",
          ]),
        ]),
      );
    }
  });

  test("inactive roles do not contribute roles or permissions", async () => {
    const response = await sendGet("/users/me", `Bearer ${accessToken("45")}`);

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      id: "45",
      email: "multi-role@database.example",
      roles: ["requester", "catalog_manager"],
      permissions: ["catalog.read", "requisitions.create", "catalog.manage"],
    });
    assert.equal(
      (response.body as AuthenticatedPrincipal).permissions.includes(
        "suppliers.manage",
      ),
      false,
    );
  });
});
