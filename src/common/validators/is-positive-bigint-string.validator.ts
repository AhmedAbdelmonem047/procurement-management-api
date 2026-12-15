import { registerDecorator, type ValidationOptions } from "class-validator";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

/** Validates a positive PostgreSQL BIGINT represented as a JSON-safe string. */
export function IsPositiveBigIntString(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target: Object, propertyKey: string | symbol) => {
    registerDecorator({
      name: "isPositiveBigIntString",
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) {
            return false;
          }

          try {
            const parsed = BigInt(value);
            return parsed > 0n && parsed <= POSTGRES_BIGINT_MAX;
          } catch {
            return false;
          }
        },
        defaultMessage(): string {
          return "$property must be a positive 64-bit integer ID";
        },
      },
    });
  };
}
