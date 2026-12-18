import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import type { PrismaService } from "../src/prisma/prisma.service.js";
import type { PasswordHasherService } from "../src/modules/auth/password-hasher.service.js";

const testConfig = {
  JWT_ACCESS_SECRET: "access-secret-for-auth-tests-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET:
    "different-refresh-secret-for-auth-tests-32-chars-minimum",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

const testUser = {
  id: 42n,
  email: "buyer@example.com",
  isActive: true,
};

interface SessionRecord {
  id: bigint;
  userId: bigint;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: bigint | null;
  userAgent: string | null;
  ipAddress: string | null;
}

function createJwtService(): JwtTokenService {
  const configService = {
    getOrThrow<T>(key: string): T {
      return testConfig[key as keyof typeof testConfig] as T;
    },
  };

  return new JwtTokenService(configService as unknown as ConfigService);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createHarness(databaseUser: typeof testUser | null = testUser) {
  const jwt = createJwtService();
  const sessions: SessionRecord[] = [];
  let nextSessionId = 100n;

  const transaction = {
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      assert.match(query.join(" "), /FOR UPDATE/i);
      const statement = query.join(" ");
      const session = statement.includes("WHERE token_hash")
        ? sessions.find(
            (candidate) => candidate.tokenHash === String(values[0]),
          )
        : sessions.find(
            (candidate) => candidate.id === BigInt(String(values[0])),
          );

      return session
        ? [
            {
              id: session.id,
              user_id: session.userId,
              expires_at: session.expiresAt,
              revoked_at: session.revokedAt,
              replaced_by_session_id: session.replacedBySessionId,
            },
          ]
        : [];
    },
    refreshSession: {
      create: async ({
        data,
      }: {
        data: Omit<SessionRecord, "id" | "revokedAt" | "replacedBySessionId">;
      }) => {
        const session: SessionRecord = {
          ...data,
          id: nextSessionId++,
          revokedAt: null,
          replacedBySessionId: null,
        };
        sessions.push(session);
        return { id: session.id };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: bigint };
        data: Partial<Pick<SessionRecord, "revokedAt" | "replacedBySessionId">>;
      }) => {
        const session = sessions.find((candidate) => candidate.id === where.id);
        assert.ok(session);
        Object.assign(session, data);
        return session;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { userId: bigint; revokedAt: null };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const session of sessions) {
          if (session.userId === where.userId && session.revokedAt === null) {
            session.revokedAt = data.revokedAt;
            count += 1;
          }
        }
        return { count };
      },
    },
    user: {
      findUnique: async () => databaseUser,
    },
  };

  const prisma = {
    $transaction: async <T>(callback: (tx: typeof transaction) => Promise<T>) =>
      callback(transaction),
  };

  const service = new AuthService(
    prisma as unknown as PrismaService,
    {} as PasswordHasherService,
    jwt,
  );

  function seedSession(options?: {
    revokedAt?: Date | null;
    replacedBySessionId?: bigint | null;
    userId?: bigint;
    expiresAt?: Date;
  }) {
    const issued = jwt.issueRefreshToken(
      (options?.userId ?? testUser.id).toString(),
    );
    const session: SessionRecord = {
      id: nextSessionId++,
      userId: options?.userId ?? testUser.id,
      tokenHash: hashToken(issued.token),
      expiresAt: options?.expiresAt ?? new Date(issued.expiresAt * 1_000),
      revokedAt: options?.revokedAt ?? null,
      replacedBySessionId: options?.replacedBySessionId ?? null,
      userAgent: "test-agent",
      ipAddress: "127.0.0.1",
    };
    sessions.push(session);
    return { token: issued.token, session };
  }

  return { service, jwt, sessions, seedSession };
}

test("refresh rotates the token, hashes the replacement, and links/revokes the old session", async () => {
  const { service, jwt, sessions, seedSession } = createHarness();
  const original = seedSession();

  const response = await service.refresh(
    { refreshToken: original.token },
    { userAgent: "rotating-client", ipAddress: "127.0.0.2" },
  );

  assert.equal(response.user.id, testUser.id.toString());
  assert.equal(response.user.email, testUser.email);
  assert.notEqual(response.refreshToken, original.token);
  assert.equal(
    jwt.verifyRefreshToken(response.refreshToken).sub,
    testUser.id.toString(),
  );

  const replacement = sessions.find(
    (session) => session.tokenHash === hashToken(response.refreshToken),
  );
  assert.ok(replacement);
  assert.notEqual(replacement.tokenHash, response.refreshToken);
  assert.equal(replacement.userAgent, "rotating-client");
  assert.equal(replacement.ipAddress, "127.0.0.2");

  assert.ok(original.session.revokedAt instanceof Date);
  assert.equal(original.session.replacedBySessionId, replacement.id);
});

test("reusing a rotated refresh token revokes all remaining active sessions", async () => {
  const { service, sessions, seedSession } = createHarness();
  const original = seedSession();
  const anotherDevice = seedSession();

  const response = await service.refresh({ refreshToken: original.token }, {});
  const replacement = sessions.find(
    (session) => session.tokenHash === hashToken(response.refreshToken),
  );
  assert.ok(replacement);
  assert.equal(anotherDevice.session.revokedAt, null);

  await assert.rejects(
    service.refresh({ refreshToken: original.token }, {}),
    UnauthorizedException,
  );

  assert.ok(replacement.revokedAt instanceof Date);
  assert.ok((anotherDevice.session.revokedAt as Date | null) instanceof Date);
});

test("logout revokes only the supplied session and is idempotent", async () => {
  const { service, sessions, seedSession } = createHarness();
  const currentDevice = seedSession();
  const otherDevice = seedSession();

  const response = await service.logout({ refreshToken: currentDevice.token });

  assert.deepEqual(response, { message: "Logged out successfully" });
  assert.ok(currentDevice.session.revokedAt instanceof Date);
  assert.equal(otherDevice.session.revokedAt, null);

  await service.logout({ refreshToken: currentDevice.token });
  assert.equal(
    sessions.filter((session) => session.revokedAt !== null).length,
    1,
  );
});

test("logout using a rotated token also revokes its replacement chain", async () => {
  const { service, sessions, seedSession } = createHarness();
  const original = seedSession();
  const otherDevice = seedSession();

  const rotated = await service.refresh({ refreshToken: original.token }, {});
  const replacement = sessions.find(
    (session) => session.tokenHash === hashToken(rotated.refreshToken),
  );
  assert.ok(replacement);

  await service.logout({ refreshToken: original.token });

  assert.ok(replacement.revokedAt instanceof Date);
  assert.equal(otherDevice.session.revokedAt, null);
});

test("refresh and logout reject invalid, tampered, and access tokens", async () => {
  const { service, jwt, seedSession } = createHarness();
  const refresh = seedSession();
  const access = jwt.issueAccessToken(testUser.id.toString(), testUser.email);
  const [encodedHeader, encodedPayload, encodedSignature] =
    refresh.token.split(".");

  assert.ok(encodedHeader && encodedPayload && encodedSignature);

  // Mutate the first signature character, not the final Base64URL character.
  // The final character contains unused pad bits for a 32-byte HS256
  // signature, so changing only those bits can decode to the original bytes.
  const tamperedSignature = `${encodedSignature[0] === "A" ? "B" : "A"}${encodedSignature.slice(1)}`;
  const tampered = `${encodedHeader}.${encodedPayload}.${tamperedSignature}`;

  assert.notDeepEqual(
    Buffer.from(tamperedSignature, "base64url"),
    Buffer.from(encodedSignature, "base64url"),
    "the tampered JWT must contain different signature bytes",
  );

  await assert.rejects(
    service.refresh({ refreshToken: "not-a-jwt" }, {}),
    UnauthorizedException,
  );
  await assert.rejects(
    service.refresh({ refreshToken: access.token }, {}),
    UnauthorizedException,
  );
  await assert.rejects(
    service.logout({ refreshToken: tampered }),
    UnauthorizedException,
  );
});

test("refresh rejects an expired database session and marks it revoked", async () => {
  const { service, seedSession } = createHarness();
  const expired = seedSession({ expiresAt: new Date(Date.now() - 1_000) });

  await assert.rejects(
    service.refresh({ refreshToken: expired.token }, {}),
    UnauthorizedException,
  );
  assert.ok(expired.session.revokedAt instanceof Date);
});

test("refresh rejects an inactive or deleted account and revokes its active sessions", async () => {
  const inactiveHarness = createHarness({ ...testUser, isActive: false });
  const inactiveSession = inactiveHarness.seedSession();

  await assert.rejects(
    inactiveHarness.service.refresh(
      { refreshToken: inactiveSession.token },
      {},
    ),
    UnauthorizedException,
  );
  assert.ok(inactiveSession.session.revokedAt instanceof Date);

  const deletedHarness = createHarness(null);
  const deletedSession = deletedHarness.seedSession();

  await assert.rejects(
    deletedHarness.service.refresh({ refreshToken: deletedSession.token }, {}),
    UnauthorizedException,
  );
  assert.ok(deletedSession.session.revokedAt instanceof Date);
});
