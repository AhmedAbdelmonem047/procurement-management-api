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

export class CreateProductDto {
  @ApiProperty({ type: String, example: "PAPER-A4-80G", maxLength: 64 })
  @Transform(({ value }) =>
    typeof value === "string" ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sku!: string;

  @ApiProperty({ type: String, example: "A4 Copy Paper 80gsm", maxLength: 200 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiProperty({
    type: String,
    example: "12",
    description: "Existing active category ID.",
  })
  @IsString()
  @MaxLength(19)
  @Matches(/^[1-9]\d*$/)
  categoryId!: string;

  @ApiProperty({
    type: Number,
    example: 145.75,
    minimum: 0.01,
    maximum: 9999999999.99,
  })
  @Transform(({ value }) => (typeof value === "string" ? Number(value) : value))
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9_999_999_999.99)
  unitPrice!: number;
}
