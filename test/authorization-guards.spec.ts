import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { ExecutionContext } from "@nestjs/common";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { JwtAuthGuard } from "../src/common/authorization/jwt-auth.guard.js";
import { RolesGuard } from "../src/common/authorization/roles.guard.js";
import { PermissionsGuard } from "../src/common/authorization/permissions.guard.js";
import {
  ANY_PERMISSIONS_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  ROLES_KEY,
} from "../src/common/authorization/authorization.constants.js";
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from "../src/common/authorization/authorization.types.js";
import type { PrismaService } from "../src/prisma/prisma.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-auth-tests-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET:
    "different-refresh-secret-for-auth-tests-32-chars-minimum",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

function createJwtService(): JwtTokenService {
  const configService = {
    getOrThrow<T>(key: string): T {
      return config[key as keyof typeof config] as T;
    },
  };
  return new JwtTokenService(configService as unknown as ConfigService);
}

// The guards only read headers and user. Picking these properties keeps the
// test double small while preserving the production request property types.
type TestRequest = Pick<AuthenticatedRequest, "headers" | "user">;

function createContext(request: TestRequest): ExecutionContext {
  const handler = () => undefined;
  class TestController {}
  return {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function createReflector(
  values: Record<string, unknown> = {},
  publicRoute = false,
) {
  return {
    getAllAndOverride<T>(key: string): T | undefined {
      return (key === IS_PUBLIC_KEY ? publicRoute : values[key]) as
        T | undefined;
    },
    getAllAndMerge<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
  };
}

const activeDatabaseUser = {
  id: 42n,
  email: "buyer@example.com",
  isActive: true,
  userRoles: [
    {
      role: {
        name: "requester",
        rolePermissions: [
          { permission: { code: "catalog.read" } },
          { permission: { code: "requisitions.create" } },
          { permission: { code: "requisitions.read.own" } },
          { permission: { code: "requisitions.submit" } },
        ],
      },
    },
  ],
};

function createAuthGuardHarness(
  user: typeof activeDatabaseUser | null = activeDatabaseUser,
  publicRoute = false,
) {
  const jwt = createJwtService();
  let lookups = 0;
  const prisma = {
    user: {
      findUnique: async () => {
        lookups += 1;
        return user;
      },
    },
  };
  const guard = new JwtAuthGuard(
    createReflector({}, publicRoute) as never,
    jwt,
    prisma as unknown as PrismaService,
  );
  return { guard, jwt, getLookups: () => lookups };
}

function createRequest(authorization?: string): TestRequest {
  return {
    headers: authorization ? { authorization } : {},
  };
}

const requester: AuthenticatedPrincipal = {
  id: "42",
  email: "buyer@example.com",
  roles: ["requester"],
  permissions: [
    "catalog.read",
    "requisitions.create",
    "requisitions.read.own",
    "requisitions.submit",
  ],
};

test("JWT guard requires a Bearer access token on non-public routes", async () => {
  const { guard } = createAuthGuardHarness();
  await assert.rejects(
    guard.canActivate(createContext(createRequest())),
    UnauthorizedException,
  );
  await assert.rejects(
    guard.canActivate(createContext(createRequest("Basic abc123"))),
    UnauthorizedException,
  );
});

test("JWT guard rejects refresh tokens and attaches current database roles/permissions", async () => {
  const { guard, jwt } = createAuthGuardHarness();
  const request = createRequest(`Bearer ${jwt.issueRefreshToken("42").token}`);
  await assert.rejects(
    guard.canActivate(createContext(request)),
    UnauthorizedException,
  );

  const accessRequest = createRequest(
    `Bearer ${jwt.issueAccessToken("42", "old-email@example.com").token}`,
  );
  assert.equal(await guard.canActivate(createContext(accessRequest)), true);
  assert.deepEqual(accessRequest.user, requester);
});

test("JWT guard rejects deleted or inactive accounts and skips public routes", async () => {
  const inactive = createAuthGuardHarness({
    ...activeDatabaseUser,
    isActive: false,
  });
  const inactiveToken = inactive.jwt.issueAccessToken(
    "42",
    "buyer@example.com",
  ).token;
  await assert.rejects(
    inactive.guard.canActivate(
      createContext(createRequest(`Bearer ${inactiveToken}`)),
    ),
    UnauthorizedException,
  );

  const deleted = createAuthGuardHarness(null);
  const deletedToken = deleted.jwt.issueAccessToken(
    "42",
    "buyer@example.com",
  ).token;
  await assert.rejects(
    deleted.guard.canActivate(
      createContext(createRequest(`Bearer ${deletedToken}`)),
    ),
    UnauthorizedException,
  );

  const publicHarness = createAuthGuardHarness(null, true);
  assert.equal(
    await publicHarness.guard.canActivate(createContext(createRequest())),
    true,
  );
  assert.equal(publicHarness.getLookups(), 0);
});

test("roles guard accepts any configured role and rejects users outside the allowed set", () => {
  const reflector = createReflector({ [ROLES_KEY]: ["admin", "requester"] });
  const guard = new RolesGuard(reflector as never);
  assert.equal(
    guard.canActivate(createContext({ ...createRequest(), user: requester })),
    true,
  );

  const receiver = { ...requester, roles: ["receiver"] };
  assert.throws(
    () =>
      guard.canActivate(createContext({ ...createRequest(), user: receiver })),
    ForbiddenException,
  );
});

test("permissions guard supports all-required and any-required permission policies", () => {
  const allGuard = new PermissionsGuard(
    createReflector({
      [PERMISSIONS_KEY]: ["catalog.read", "requisitions.create"],
    }) as never,
  );
  assert.equal(
    allGuard.canActivate(
      createContext({ ...createRequest(), user: requester }),
    ),
    true,
  );

  const anyGuard = new PermissionsGuard(
    createReflector({
      [ANY_PERMISSIONS_KEY]: ["requisitions.read.own", "requisitions.read.all"],
    }) as never,
  );
  assert.equal(
    anyGuard.canActivate(
      createContext({ ...createRequest(), user: requester }),
    ),
    true,
  );

  assert.throws(
    () =>
      allGuard.canActivate(
        createContext({
          ...createRequest(),
          user: { ...requester, permissions: ["catalog.read"] },
        }),
      ),
    ForbiddenException,
  );
});

test("role and permission guards reject protected metadata without an authenticated principal", () => {
  const roles = new RolesGuard(
    createReflector({ [ROLES_KEY]: ["admin"] }) as never,
  );
  const permissions = new PermissionsGuard(
    createReflector({ [PERMISSIONS_KEY]: ["suppliers.read"] }) as never,
  );
  const request = createRequest();

  assert.throws(
    () => roles.canActivate(createContext(request)),
    UnauthorizedException,
  );
  assert.throws(
    () => permissions.canActivate(createContext(request)),
    UnauthorizedException,
  );
});
