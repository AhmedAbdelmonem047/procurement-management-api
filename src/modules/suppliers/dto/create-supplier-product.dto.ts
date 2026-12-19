import { Transform } from "class-transformer";
import {
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class CreateSupplierProductDto {
  @ApiProperty({
    type: String,
    example: "123",
    description: "Existing product ID.",
  })
  @IsString()
  @MaxLength(19)
  @Matches(/^[1-9]\d*$/)
  productId!: string;

  @ApiProperty({ type: String, example: "NILE-PAPER-A4", maxLength: 64 })
  @Transform(({ value }) =>
    typeof value === "string" ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  supplierSku!: string;

  @ApiProperty({
    type: Number,
    example: 125.5,
    minimum: 0.01,
    maximum: 9999999999.99,
  })
  @Transform(({ value }) => (typeof value === "string" ? Number(value) : value))
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9_999_999_999.99)
  unitPrice!: number;
}
