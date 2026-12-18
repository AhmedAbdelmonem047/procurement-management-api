import { ValidationPipe } from "@nestjs/common";
import type { ArgumentMetadata } from "@nestjs/common";

/**
 * Reflect metadata emits the JavaScript BigInt function for TypeScript
 * `bigint` parameters. Nest types ArgumentMetadata.metatype as a constructable
 * Type, while BigInt is callable but not constructable. This type-only bridge
 * lets us compare the actual runtime metadata by identity without weakening
 * any validation behavior.
 */
const BIGINT_METADATA_TYPE = BigInt as unknown as NonNullable<
  ArgumentMetadata["metatype"]
>;

/**
 * Application-wide DTO validation.
 *
 * Nest's built-in ValidationPipe skips the standard JavaScript scalar types,
 * but BigInt is not in that list. Controllers in this application type route
 * IDs as `bigint` and validate/convert them with ParseBigIntPipe. Without this
 * override the global pipe sends those path values to class-validator as if
 * BigInt were a decorated DTO, which produces an `unknownValue` error before
 * ParseBigIntPipe gets a chance to run.
 *
 * Only BigInt metadata is skipped here. DTO classes continue through the full
 * class-validator/class-transformer pipeline with all strict options enabled.
 */
class BigIntAwareValidationPipe extends ValidationPipe {
  protected override toValidate(metadata: ArgumentMetadata): boolean {
    if (metadata.metatype === BIGINT_METADATA_TYPE) {
      return false;
    }

    return super.toValidate(metadata);
  }
}

export function createAppValidationPipe(): ValidationPipe {
  return new BigIntAwareValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    transformOptions: {
      enableImplicitConversion: false,
    },
  });
}
