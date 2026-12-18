import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/authorization/authorization.decorators.js";
import type { AuthenticatedPrincipal } from "../../common/authorization/authorization.types.js";

@ApiTags("Users")
@ApiBearerAuth()
@Controller("users")
export class UsersController {
  /** Return the authenticated user's current database-backed roles and permissions. */
  @Get("me")
  @ApiOkResponse({
    description:
      "The authenticated user's profile and effective access grants.",
  })
  getCurrentUser(@CurrentUser() user: AuthenticatedPrincipal) {
    return user;
  }
}
