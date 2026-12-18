import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../../prisma/prisma.service.js";
import { JwtTokenService } from "../../modules/auth/jwt-token.service.js";
import { IS_PUBLIC_KEY } from "./authorization.constants.js";
import type { AuthenticatedRequest } from "./authorization.types.js";

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtTokenService: JwtTokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match =
      typeof authorization === "string"
        ? /^Bearer\s+([^\s]+)$/i.exec(authorization.trim())
        : null;

    if (!match) {
      throw new UnauthorizedException(
        "A valid Bearer access token is required",
      );
    }

    const claims = this.jwtTokenService.verifyAccessToken(match[1]);
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(claims.sub) },
      select: {
        id: true,
        email: true,
        isActive: true,
        userRoles: {
          where: { role: { isActive: true } },
          select: {
            role: {
              select: {
                name: true,
                rolePermissions: {
                  select: {
                    permission: {
                      select: { code: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException("The account is unavailable");
    }

    const roles = user.userRoles.map(({ role }) => role.name);
    const permissions = new Set(
      user.userRoles.flatMap(({ role }) =>
        role.rolePermissions.map(({ permission }) => permission.code),
      ),
    );

    // Authorization data is deliberately loaded from PostgreSQL on every
    // request. Role changes and account deactivation therefore take effect
    // without waiting for an already-issued access JWT to expire.
    request.user = {
      id: user.id.toString(),
      email: user.email,
      roles,
      permissions: [...permissions],
    };

    return true;
  }
}
