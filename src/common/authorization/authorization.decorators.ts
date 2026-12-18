import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import {
  ANY_PERMISSIONS_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  ROLES_KEY,
} from "./authorization.constants.js";
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from "./authorization.types.js";

/** Mark an endpoint or an entire controller as exempt from the access-token guard. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Allow users with at least one of the listed role names. */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

/** Require every listed permission. */
export const Permissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** Require at least one listed permission (useful for own-vs-all read policies). */
export const AnyPermissions = (...permissions: string[]) =>
  SetMetadata(ANY_PERMISSIONS_KEY, permissions);

/** Access the principal populated by JwtAuthGuard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedPrincipal => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException("Authentication is required");
    }
    return request.user;
  },
);
