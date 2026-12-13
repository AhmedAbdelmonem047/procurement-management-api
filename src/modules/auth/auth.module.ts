import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { JwtTokenService } from "./jwt-token.service.js";
import { PasswordHasherService } from "./password-hasher.service.js";

@Module({
  controllers: [AuthController],
  providers: [AuthService, JwtTokenService, PasswordHasherService],
  exports: [AuthService, JwtTokenService],
})
export class AuthModule {}
