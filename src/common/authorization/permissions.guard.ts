import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ANY_PERMISSIONS_KEY,
  PERMISSIONS_KEY,
} from "./authorization.constants.js";
import type { AuthenticatedRequest } from "./authorization.types.js";

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredAll =
      this.reflector.getAllAndMerge<string[]>(PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const requiredAny =
      this.reflector.getAllAndMerge<string[]>(ANY_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (requiredAll.length === 0 && requiredAny.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException("Authentication is required");
    }

    const granted = new Set(user.permissions);
    const missing = requiredAll.filter(
      (permission) => !granted.has(permission),
    );
    const anyMatched =
      requiredAny.length === 0 ||
      requiredAny.some((permission) => granted.has(permission));

    if (missing.length > 0 || !anyMatched) {
      throw new ForbiddenException("You do not have the required permission");
    }

    return true;
  }
}
