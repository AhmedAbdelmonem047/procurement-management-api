import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { LoginDto } from "../src/modules/auth/dto/login.dto.js";
import { RefreshTokenDto } from "../src/modules/auth/dto/refresh-token.dto.js";
import { RegisterDto } from "../src/modules/auth/dto/register.dto.js";

const validationPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  forbidUnknownValues: true,
  transformOptions: {
    enableImplicitConversion: false,
  },
});

async function validateBody<T>(
  value: unknown,
  metatype: new () => T,
): Promise<T> {
  return validationPipe.transform(value, {
    type: "body",
    metatype,
    data: undefined,
  }) as Promise<T>;
}

test("registration DTO trims and lowercases email while accepting a valid password", async () => {
  const result = await validateBody(
    { email: "  BUYER@Example.COM ", password: "Correct-Horse-42!" },
    RegisterDto,
  );

  assert.equal(result.email, "buyer@example.com");
  assert.equal(result.password, "Correct-Horse-42!");
});

test("registration DTO rejects invalid email and passwords outside its length limits", async () => {
  await assert.rejects(
    validateBody(
      { email: "not-an-email", password: "Correct-Horse-42!" },
      RegisterDto,
    ),
    BadRequestException,
  );
  await assert.rejects(
    validateBody(
      { email: "buyer@example.com", password: "short" },
      RegisterDto,
    ),
    BadRequestException,
  );
  await assert.rejects(
    validateBody(
      { email: "buyer@example.com", password: "x".repeat(129) },
      RegisterDto,
    ),
    BadRequestException,
  );
});

test("login DTO rejects empty credentials and non-email addresses", async () => {
  await assert.rejects(
    validateBody({ email: "buyer@example.com", password: "" }, LoginDto),
    BadRequestException,
  );
  await assert.rejects(
    validateBody({ email: "invalid", password: "some-password" }, LoginDto),
    BadRequestException,
  );
});

test("refresh DTO requires a non-empty string within the JWT size limit", async () => {
  const valid = await validateBody(
    { refreshToken: "a.valid-looking-token" },
    RefreshTokenDto,
  );
  assert.equal(valid.refreshToken, "a.valid-looking-token");

  await assert.rejects(
    validateBody({ refreshToken: "" }, RefreshTokenDto),
    BadRequestException,
  );
  await assert.rejects(
    validateBody({ refreshToken: "x".repeat(8_193) }, RefreshTokenDto),
    BadRequestException,
  );
});

test("validation rejects unexpected body fields rather than silently accepting them", async () => {
  await assert.rejects(
    validateBody(
      {
        email: "buyer@example.com",
        password: "Correct-Horse-42!",
        isAdmin: true,
      },
      RegisterDto,
    ),
    BadRequestException,
  );
});
