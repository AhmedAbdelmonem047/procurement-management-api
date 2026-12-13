import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthModule } from "../modules/auth/auth.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { JwtAuthGuard } from "./authorization/jwt-auth.guard.js";
import { PermissionsGuard } from "./authorization/permissions.guard.js";
import { RolesGuard } from "./authorization/roles.guard.js";

@Module({
  imports: [AuthModule, PrismaModule],
  providers: [
    // New application routes are authenticated by default. Public endpoints
    // must opt out explicitly with @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class CommonModule {}
