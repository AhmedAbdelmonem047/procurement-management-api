import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

const JWT_ISSUER = "procurement-management-api";
const JWT_AUDIENCE = "procurement-management-api";
const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_LENGTH = 8_192;

type TokenType = "access" | "refresh";

interface JwtHeader {
  alg: "HS256";
  typ: "JWT";
}

export interface JwtClaims {
  sub: string;
  tokenType: TokenType;
  jti: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
  email?: string;
}

export interface IssuedJwt {
  token: string;
  expiresAt: number;
}

@Injectable()
export class JwtTokenService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(configService: ConfigService) {
    this.accessSecret = configService.getOrThrow<string>("JWT_ACCESS_SECRET");
    this.refreshSecret = configService.getOrThrow<string>("JWT_REFRESH_SECRET");
    this.accessTtlSeconds = configService.getOrThrow<number>(
      "JWT_ACCESS_TTL_SECONDS",
    );
    this.refreshTtlSeconds = configService.getOrThrow<number>(
      "JWT_REFRESH_TTL_SECONDS",
    );
  }

  issueAccessToken(userId: string, email: string): IssuedJwt {
    return this.issueToken(
      "access",
      userId,
      this.accessSecret,
      this.accessTtlSeconds,
      {
        email,
      },
    );
  }

  issueRefreshToken(userId: string): IssuedJwt {
    return this.issueToken(
      "refresh",
      userId,
      this.refreshSecret,
      this.refreshTtlSeconds,
    );
  }

  verifyAccessToken(token: string): JwtClaims {
    return this.verifyToken(token, "access", this.accessSecret);
  }

  verifyRefreshToken(token: string): JwtClaims {
    return this.verifyToken(token, "refresh", this.refreshSecret);
  }

  getAccessTtlSeconds(): number {
    return this.accessTtlSeconds;
  }

  getRefreshTtlSeconds(): number {
    return this.refreshTtlSeconds;
  }

  private issueToken(
    tokenType: TokenType,
    userId: string,
    secret: string,
    ttlSeconds: number,
    extraClaims: Pick<JwtClaims, "email"> | Record<string, never> = {},
  ): IssuedJwt {
    const issuedAt = Math.floor(Date.now() / 1_000);
    const expiresAt = issuedAt + ttlSeconds;
    const header: JwtHeader = { alg: "HS256", typ: "JWT" };
    const payload: JwtClaims = {
      sub: userId,
      tokenType,
      jti: randomUUID(),
      iat: issuedAt,
      exp: expiresAt,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      ...extraClaims,
    };

    const encodedHeader = this.encodeJson(header);
    const encodedPayload = this.encodeJson(payload);
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = this.sign(signingInput, secret);

    return {
      token: `${signingInput}.${signature.toString("base64url")}`,
      expiresAt,
    };
  }

  private verifyToken(
    token: string,
    expectedType: TokenType,
    secret: string,
  ): JwtClaims {
    try {
      if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
        throw new Error("Invalid token length");
      }

      const parts = token.split(".");

      if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
        throw new Error("Invalid token format");
      }

      const [encodedHeader, encodedPayload, encodedSignature] = parts;
      const header = this.decodeJson<JwtHeader>(encodedHeader);

      if (header.alg !== "HS256" || header.typ !== "JWT") {
        throw new Error("Unsupported token header");
      }

      const signingInput = `${encodedHeader}.${encodedPayload}`;
      const expectedSignature = this.sign(signingInput, secret);
      const receivedSignature = Buffer.from(encodedSignature, "base64url");

      if (
        receivedSignature.length !== expectedSignature.length ||
        !timingSafeEqual(receivedSignature, expectedSignature)
      ) {
        throw new Error("Invalid token signature");
      }

      const claims = this.decodeJson<JwtClaims>(encodedPayload);
      const now = Math.floor(Date.now() / 1_000);

      if (
        claims.tokenType !== expectedType ||
        claims.iss !== JWT_ISSUER ||
        claims.aud !== JWT_AUDIENCE ||
        typeof claims.sub !== "string" ||
        !/^[1-9]\d{0,18}$/.test(claims.sub) ||
        typeof claims.jti !== "string" ||
        claims.jti.length === 0 ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp) ||
        claims.iat > now + CLOCK_SKEW_SECONDS ||
        claims.exp <= now ||
        claims.exp <= claims.iat
      ) {
        throw new Error("Invalid or expired token claims");
      }

      if (expectedType === "access" && typeof claims.email !== "string") {
        throw new Error("Access token is missing its email claim");
      }

      return claims;
    } catch {
      // Expose one consistent authentication error; do not leak token parsing
      // or signature-validation details to callers.
      throw new UnauthorizedException("Invalid or expired token");
    }
  }

  private sign(value: string, secret: string): Buffer {
    return createHmac("sha256", secret).update(value).digest();
  }

  private encodeJson(value: object): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
  }

  private decodeJson<T>(value: string): T {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as T;
  }
}
