import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { IsPositiveBigIntString } from "../../../common/validators/is-positive-bigint-string.validator.js";

const POSTGRES_INTEGER_MAX = 2_147_483_647;

export class CreateGoodsReceiptItemDto {
  @ApiProperty({
    type: String,
    example: "12",
    description:
      "Product ID of a line on the selected purchase order. It must be unique in this receipt.",
  })
  @IsString()
  @IsPositiveBigIntString()
  productId!: string;

  @ApiProperty({
    type: Number,
    minimum: 0,
    maximum: POSTGRES_INTEGER_MAX,
    example: 18,
    description: "Quantity accepted into inventory.",
  })
  @IsInt()
  @Min(0)
  @Max(POSTGRES_INTEGER_MAX)
  quantityAccepted!: number;

  @ApiProperty({
    type: Number,
    minimum: 0,
    maximum: POSTGRES_INTEGER_MAX,
    example: 2,
    description:
      "Quantity rejected during inspection. Rejected units do not increase inventory.",
  })
  @IsInt()
  @Min(0)
  @Max(POSTGRES_INTEGER_MAX)
  quantityRejected!: number;

  @ApiPropertyOptional({ type: String, maxLength: 2_000 })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;
}
