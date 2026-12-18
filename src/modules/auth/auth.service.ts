import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
import { JwtTokenService, type IssuedJwt } from "./jwt-token.service.js";
import { PasswordHasherService } from "./password-hasher.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { RefreshTokenDto } from "./dto/refresh-token.dto.js";
import { RegisterDto } from "./dto/register.dto.js";

export interface AuthenticationMetadata {
  userAgent?: string;
  ipAddress?: string;
}

interface LockedRefreshSession {
  id: bigint;
  user_id: bigint;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_session_id: bigint | null;
}

interface AuthTransaction {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
  refreshSession: {
    create(args: {
      data: {
        userId: bigint;
        tokenHash: string;
        expiresAt: Date;
        userAgent?: string;
        ipAddress?: string;
      };
      select?: { id: true };
    }): Promise<{ id: bigint }>;
    update(args: {
      where: { id: bigint };
      data: { revokedAt: Date; replacedBySessionId?: bigint };
    }): Promise<unknown>;
    updateMany(args: {
      where: { userId: bigint; revokedAt: null };
      data: { revokedAt: Date };
    }): Promise<{ count: number }>;
  };
  user: {
    findUnique(args: {
      where: { id: bigint };
      select: { id: true; email: true; isActive: true };
    }): Promise<{ id: bigint; email: string; isActive: boolean } | null>;
  };
}

interface AuthenticatedUser {
  id: bigint;
  email: string;
}

interface TokenPair {
  accessToken: IssuedJwt;
  refreshToken: IssuedJwt;
}

// A fixed, valid scrypt hash is used for unknown emails so failed login
// attempts still perform the same expensive password-verification operation.
const DUMMY_PASSWORD_HASH =
  "scrypt$32768$8$1$Lkba8dBf2gsTvrTCZgfaTA$OgwaLc8Hjf6kweDzJR3d8PBjoO0DDWva0QtVLVZpxhn96H40fX800UgE6Rg4UL4aQ_9DpXB8OWxfhawS-453Ag";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasherService,
    private readonly jwtTokenService: JwtTokenService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await this.passwordHasher.hash(dto.password);

    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          passwordHash,
        },
        select: {
          id: true,
          email: true,
          isActive: true,
          createdAt: true,
        },
      });

      return {
        id: user.id.toString(),
        email: user.email,
        isActive: user.isActive,
        createdAt: user.createdAt,
      };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          "An account with this email already exists",
        );
      }

      throw error;
    }
  }

  async login(dto: LoginDto, metadata: AuthenticationMetadata) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        isActive: true,
      },
    });

    // Perform a real scrypt verification even when the email is unknown.
    // This reduces response-time differences that could reveal account state.
    const passwordMatches = await this.passwordHasher.verify(
      dto.password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );

    if (!user || !user.isActive || !passwordMatches) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const tokens = this.issueTokenPair(user.id.toString(), user.email);

    // Refresh tokens are high-entropy values. A one-way SHA-256 digest is
    // sufficient for lookup and avoids storing a replayable bearer token.
    await this.prisma.refreshSession.create({
      data: {
        userId: user.id,
        tokenHash: this.hashRefreshToken(tokens.refreshToken.token),
        expiresAt: new Date(tokens.refreshToken.expiresAt * 1_000),
        userAgent: metadata.userAgent?.slice(0, 512),
        ipAddress: metadata.ipAddress,
      },
    });

    return this.buildTokenResponse(user, tokens);
  }

  /**
   * Rotate a refresh token exactly once. The old row is locked until the new
   * session is inserted and the old session is linked to it in the same
   * transaction. Reuse of a rotated token revokes every still-active session
   * for that user because this schema does not maintain separate token-family
   * identifiers.
   */
  async refresh(dto: RefreshTokenDto, metadata: AuthenticationMetadata) {
    const claims = this.jwtTokenService.verifyRefreshToken(dto.refreshToken);
    const tokenHash = this.hashRefreshToken(dto.refreshToken);
    const userId = BigInt(claims.sub);

    const outcome = await this.prisma.$transaction(
      async (client) => {
        const transaction = client as unknown as AuthTransaction;
        const session = await this.lockRefreshSession(transaction, tokenHash);

        if (!session || session.user_id !== userId) {
          return { ok: false as const };
        }

        const now = new Date();

        if (session.revoked_at) {
          if (session.replaced_by_session_id !== null) {
            // A previously rotated token has been presented again. Treat this
            // as possible theft/replay and revoke all remaining user sessions.
            await transaction.refreshSession.updateMany({
              where: {
                userId: session.user_id,
                revokedAt: null,
              },
              data: { revokedAt: now },
            });
          }

          return { ok: false as const };
        }

        if (session.expires_at.getTime() <= now.getTime()) {
          await transaction.refreshSession.update({
            where: { id: session.id },
            data: { revokedAt: now },
          });
          return { ok: false as const };
        }

        const user = await transaction.user.findUnique({
          where: { id: session.user_id },
          select: {
            id: true,
            email: true,
            isActive: true,
          },
        });

        if (!user || !user.isActive) {
          await transaction.refreshSession.updateMany({
            where: {
              userId: session.user_id,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
          return { ok: false as const };
        }

        const tokens = this.issueTokenPair(user.id.toString(), user.email);
        const newSession = await transaction.refreshSession.create({
          data: {
            userId: user.id,
            tokenHash: this.hashRefreshToken(tokens.refreshToken.token),
            expiresAt: new Date(tokens.refreshToken.expiresAt * 1_000),
            userAgent: metadata.userAgent?.slice(0, 512),
            ipAddress: metadata.ipAddress,
          },
          select: { id: true },
        });

        await transaction.refreshSession.update({
          where: { id: session.id },
          data: {
            revokedAt: now,
            replacedBySessionId: newSession.id,
          },
        });

        return { ok: true as const, user, tokens };
      },
      { maxWait: 5_000, timeout: 10_000 },
    );

    if (!outcome.ok) {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }

    return this.buildTokenResponse(outcome.user, outcome.tokens);
  }

  /**
   * Revoke the session represented by the supplied refresh token and any
   * successor sessions created by rotation. This also closes the race where
   * refresh wins just before logout. Other devices' independent sessions are
   * left untouched.
   */
  async logout(dto: RefreshTokenDto) {
    const claims = this.jwtTokenService.verifyRefreshToken(dto.refreshToken);
    const tokenHash = this.hashRefreshToken(dto.refreshToken);
    const userId = BigInt(claims.sub);

    await this.prisma.$transaction(
      async (client) => {
        const transaction = client as unknown as AuthTransaction;
        const session = await this.lockRefreshSession(transaction, tokenHash);

        if (!session || session.user_id !== userId) {
          return;
        }

        // Follow the one-to-one replacement chain. If a refresh request rotated
        // this token immediately before logout acquired its lock, logout still
        // revokes the replacement rather than leaving the user signed in.
        const revokedAt = new Date();
        let currentSession: LockedRefreshSession | undefined = session;

        while (currentSession && currentSession.user_id === userId) {
          if (currentSession.revoked_at === null) {
            await transaction.refreshSession.update({
              where: { id: currentSession.id },
              data: { revokedAt },
            });
          }

          const nextSessionId = currentSession.replaced_by_session_id;
          if (nextSessionId === null) {
            break;
          }

          currentSession = await this.lockRefreshSessionById(
            transaction,
            nextSessionId,
          );
        }
      },
      { maxWait: 5_000, timeout: 10_000 },
    );

    return { message: "Logged out successfully" };
  }

  private issueTokenPair(userId: string, email: string): TokenPair {
    return {
      accessToken: this.jwtTokenService.issueAccessToken(userId, email),
      refreshToken: this.jwtTokenService.issueRefreshToken(userId),
    };
  }

  private buildTokenResponse(user: AuthenticatedUser, tokens: TokenPair) {
    return {
      user: {
        id: user.id.toString(),
        email: user.email,
      },
      tokenType: "Bearer" as const,
      accessToken: tokens.accessToken.token,
      refreshToken: tokens.refreshToken.token,
      expiresIn: {
        accessToken: this.jwtTokenService.getAccessTtlSeconds(),
        refreshToken: this.jwtTokenService.getRefreshTtlSeconds(),
      },
    };
  }

  private async lockRefreshSession(
    transaction: AuthTransaction,
    tokenHash: string,
  ): Promise<LockedRefreshSession | undefined> {
    // Prisma's normal find/update sequence is vulnerable to two concurrent
    // rotations both reading the same active row. FOR UPDATE serializes them.
    const sessions = await transaction.$queryRaw<LockedRefreshSession[]>`
      SELECT
        id,
        user_id,
        expires_at,
        revoked_at,
        replaced_by_session_id
      FROM refresh_sessions
      WHERE token_hash = ${tokenHash}
      FOR UPDATE
    `;

    return sessions[0];
  }

  private async lockRefreshSessionById(
    transaction: AuthTransaction,
    sessionId: bigint,
  ): Promise<LockedRefreshSession | undefined> {
    const sessions = await transaction.$queryRaw<LockedRefreshSession[]>`
      SELECT
        id,
        user_id,
        expires_at,
        revoked_at,
        replaced_by_session_id
      FROM refresh_sessions
      WHERE id = ${sessionId}
      FOR UPDATE
    `;

    return sessions[0];
  }

  private hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    );
  }
}
