import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PasswordHasherService } from "../src/modules/auth/password-hasher.service.js";
import type { PrismaService } from "../src/prisma/prisma.service.js";

const config = {
  JWT_ACCESS_SECRET: "access-secret-for-auth-tests-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET:
    "different-refresh-secret-for-auth-tests-32-chars-minimum",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

const PASSWORD = "Correct-Horse-Battery-42!";

interface TestUser {
  id: bigint;
  email: string;
  passwordHash: string;
  isActive: boolean;
  createdAt: Date;
}

interface TestRefreshSession {
  userId: bigint;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string;
  ipAddress?: string;
}

function createJwtTokenService(): JwtTokenService {
  const configService = {
    getOrThrow<T>(key: string): T {
      return config[key as keyof typeof config] as T;
    },
  };

  return new JwtTokenService(configService as unknown as ConfigService);
}

function createAuthHarness() {
  const users: TestUser[] = [];
  const refreshSessions: TestRefreshSession[] = [];
  let nextUserId = 1n;

  const prisma = {
    user: {
      create: async ({
        data,
      }: {
        data: { email: string; passwordHash: string };
      }) => {
        if (users.some((user) => user.email === data.email)) {
          throw Object.assign(new Error("Unique constraint failed"), {
            code: "P2002",
          });
        }

        const user: TestUser = {
          id: nextUserId++,
          email: data.email,
          passwordHash: data.passwordHash,
          isActive: true,
          createdAt: new Date(),
        };
        users.push(user);
        return user;
      },
      findUnique: async ({
        where,
      }: {
        where: { email?: string; id?: bigint };
      }) => {
        if (where.email !== undefined) {
          return users.find((user) => user.email === where.email) ?? null;
        }
        if (where.id !== undefined) {
          return users.find((user) => user.id === where.id) ?? null;
        }
        return null;
      },
    },
    refreshSession: {
      create: async ({ data }: { data: TestRefreshSession }) => {
        refreshSessions.push(data);
        return { id: BigInt(refreshSessions.length) };
      },
    },
  };

  const passwordHasher = new PasswordHasherService();
  const jwt = createJwtTokenService();
  const service = new AuthService(
    prisma as unknown as PrismaService,
    passwordHasher,
    jwt,
  );

  return { service, users, refreshSessions, passwordHasher, jwt };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

test("registration normalizes email, stores a salted password hash, and never returns it", async () => {
  const { service, users, passwordHasher } = createAuthHarness();

  const response = await service.register({
    email: "  BUYER@Example.COM ",
    password: PASSWORD,
  });

  assert.equal(response.email, "buyer@example.com");
  assert.equal(response.id, "1");
  assert.equal(response.isActive, true);
  assert.equal(users.length, 1);
  assert.notEqual(users[0].passwordHash, PASSWORD);
  assert.match(users[0].passwordHash, /^scrypt\$/);
  assert.equal(
    await passwordHasher.verify(PASSWORD, users[0].passwordHash),
    true,
  );
  assert.equal("passwordHash" in response, false);
  assert.equal("password" in response, false);
});

test("registration converts duplicate-email database errors into ConflictException", async () => {
  const { service } = createAuthHarness();
  await service.register({ email: "buyer@example.com", password: PASSWORD });

  await assert.rejects(
    service.register({ email: "BUYER@example.com", password: PASSWORD }),
    ConflictException,
  );
});

test("login issues separate JWTs and persists only a refresh-token hash", async () => {
  const { service, users, refreshSessions, jwt } = createAuthHarness();
  await service.register({ email: "buyer@example.com", password: PASSWORD });

  const userAgent = "test-client/1.0";
  const ipAddress = "127.0.0.1";
  const response = await service.login(
    { email: " BUYER@example.com ", password: PASSWORD },
    { userAgent, ipAddress },
  );

  assert.equal(response.user.id, users[0].id.toString());
  assert.equal(response.user.email, "buyer@example.com");
  assert.equal(response.tokenType, "Bearer");
  assert.notEqual(response.accessToken, response.refreshToken);
  assert.equal(jwt.verifyAccessToken(response.accessToken).tokenType, "access");
  assert.equal(
    jwt.verifyRefreshToken(response.refreshToken).tokenType,
    "refresh",
  );
  assert.deepEqual(response.expiresIn, {
    accessToken: 900,
    refreshToken: 604_800,
  });

  assert.equal(refreshSessions.length, 1);
  assert.equal(refreshSessions[0].tokenHash, sha256(response.refreshToken));
  assert.notEqual(refreshSessions[0].tokenHash, response.refreshToken);
  assert.equal(refreshSessions[0].userId, users[0].id);
  assert.equal(refreshSessions[0].userAgent, userAgent);
  assert.equal(refreshSessions[0].ipAddress, ipAddress);
  assert.equal(
    refreshSessions[0].expiresAt.getTime(),
    jwt.verifyRefreshToken(response.refreshToken).exp * 1_000,
  );
});

test("login rejects incorrect, unknown, and inactive accounts with the same exception", async () => {
  const { service, users } = createAuthHarness();
  await service.register({ email: "buyer@example.com", password: PASSWORD });

  await assert.rejects(
    service.login(
      { email: "buyer@example.com", password: "Wrong-Password-42!" },
      {},
    ),
    UnauthorizedException,
  );
  await assert.rejects(
    service.login({ email: "unknown@example.com", password: PASSWORD }, {}),
    UnauthorizedException,
  );

  users[0].isActive = false;
  await assert.rejects(
    service.login({ email: "buyer@example.com", password: PASSWORD }, {}),
    UnauthorizedException,
  );
});

test("login truncates oversized user-agent metadata before persistence", async () => {
  const { service, refreshSessions } = createAuthHarness();
  await service.register({ email: "buyer@example.com", password: PASSWORD });

  const longUserAgent = "A".repeat(700);
  const response = await service.login(
    { email: "buyer@example.com", password: PASSWORD },
    { userAgent: longUserAgent, ipAddress: "127.0.0.1" },
  );

  assert.ok(response.refreshToken);
  assert.equal(refreshSessions[0].userAgent?.length, 512);
});
