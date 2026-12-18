import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Request } from "express";
import { AuthService, type AuthenticationMetadata } from "./auth.service.js";
import { LoginDto } from "./dto/login.dto.js";
import { RefreshTokenDto } from "./dto/refresh-token.dto.js";
import { RegisterDto } from "./dto/register.dto.js";
import { Public } from "../../common/authorization/authorization.decorators.js";

@ApiTags("Authentication")
@Public()
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @ApiCreatedResponse({ description: "The account was created." })
  @ApiConflictResponse({
    description: "The email address is already registered.",
  })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "Access and refresh JWTs were issued." })
  @ApiUnauthorizedResponse({ description: "The credentials are invalid." })
  login(@Body() dto: LoginDto, @Req() request: Request) {
    return this.authService.login(dto, this.getMetadata(request));
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The refresh token was rotated and new JWTs were issued.",
  })
  @ApiUnauthorizedResponse({
    description: "The refresh token is invalid, expired, revoked, or reused.",
  })
  refresh(@Body() dto: RefreshTokenDto, @Req() request: Request) {
    return this.authService.refresh(dto, this.getMetadata(request));
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The refresh session was revoked." })
  @ApiUnauthorizedResponse({
    description: "The refresh token is invalid or expired.",
  })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto);
  }

  private getMetadata(request: Request): AuthenticationMetadata {
    return {
      userAgent: request.get("user-agent"),
      ipAddress: request.ip,
    };
  }
}
