import { Transform } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsNumber, IsString, Max, Min } from "class-validator";
import { IsPositiveBigIntString } from "../../../common/validators/is-positive-bigint-string.validator.js";

export class CreatePurchaseOrderItemDto {
  @ApiProperty({
    type: String,
    example: "12",
    description: "Product ID from the source requisition and supplier offer.",
  })
  @IsString()
  @IsPositiveBigIntString()
  productId!: string;

  @ApiProperty({
    type: Number,
    example: 25,
    minimum: 1,
    maximum: 2_147_483_647,
    description: "Purchase quantity in whole units.",
  })
  @Transform(({ value }) =>
    typeof value === "string" && value.trim() !== "" ? Number(value) : value,
  )
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 0 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity!: number;
}
