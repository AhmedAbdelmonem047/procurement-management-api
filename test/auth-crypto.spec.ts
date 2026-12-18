import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConfigService } from "@nestjs/config";
import { UnauthorizedException } from "@nestjs/common";
import { JwtTokenService } from "../src/modules/auth/jwt-token.service.js";
import { PasswordHasherService } from "../src/modules/auth/password-hasher.service.js";

const testConfig = {
  JWT_ACCESS_SECRET: "access-secret-for-auth-tests-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET:
    "different-refresh-secret-for-auth-tests-32-chars-minimum",
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 604_800,
};

function createJwtService(): JwtTokenService {
  const configService = {
    getOrThrow<T>(key: string): T {
      return testConfig[key as keyof typeof testConfig] as T;
    },
  };

  return new JwtTokenService(configService as unknown as ConfigService);
}

test("password hashes are salted and only verify the matching password", async () => {
  const hasher = new PasswordHasherService();
  const password = "correct horse battery staple";
  const firstHash = await hasher.hash(password);
  const secondHash = await hasher.hash(password);

  assert.notEqual(firstHash, secondHash);
  assert.equal(await hasher.verify(password, firstHash), true);
  assert.equal(await hasher.verify("incorrect password", firstHash), false);
  assert.equal(await hasher.verify(password, secondHash), true);
});

test("password verification rejects malformed or unsupported hash formats", async () => {
  const hasher = new PasswordHasherService();

  assert.equal(await hasher.verify("some password", "not-a-valid-hash"), false);
  assert.equal(
    await hasher.verify("some password", "scrypt$999999$8$1$c2FsdA$aGFzaA"),
    false,
  );
});

test("access and refresh JWTs use separate types and can be verified", () => {
  const jwt = createJwtService();
  const access = jwt.issueAccessToken("42", "buyer@example.com");
  const refresh = jwt.issueRefreshToken("42");

  const accessClaims = jwt.verifyAccessToken(access.token);
  const refreshClaims = jwt.verifyRefreshToken(refresh.token);

  assert.equal(accessClaims.sub, "42");
  assert.equal(accessClaims.email, "buyer@example.com");
  assert.equal(accessClaims.tokenType, "access");
  assert.equal(refreshClaims.sub, "42");
  assert.equal(refreshClaims.tokenType, "refresh");
  assert.ok(access.expiresAt < refresh.expiresAt);
});

test("JWT verification rejects tampering and using a refresh token as access", () => {
  const jwt = createJwtService();
  const access = jwt.issueAccessToken("42", "buyer@example.com");
  const refresh = jwt.issueRefreshToken("42");
  const [header, payload, signature] = access.token.split(".");
  const replacement = signature.startsWith("A") ? "B" : "A";
  const tampered = `${header}.${payload}.${replacement}${signature.slice(1)}`;

  assert.throws(() => jwt.verifyAccessToken(tampered), UnauthorizedException);
  assert.throws(
    () => jwt.verifyAccessToken(refresh.token),
    UnauthorizedException,
  );
});

test("JWT verification rejects expired access and refresh tokens", () => {
  const jwt = createJwtService();
  const access = jwt.issueAccessToken("42", "buyer@example.com");
  const refresh = jwt.issueRefreshToken("42");
  const originalNow = Date.now;

  try {
    // Move beyond both token expiry times and the verifier's 60-second clock skew.
    Date.now = () =>
      (Math.max(access.expiresAt, refresh.expiresAt) + 61) * 1_000;
    assert.throws(
      () => jwt.verifyAccessToken(access.token),
      UnauthorizedException,
    );
    assert.throws(
      () => jwt.verifyRefreshToken(refresh.token),
      UnauthorizedException,
    );
  } finally {
    Date.now = originalNow;
  }
});
