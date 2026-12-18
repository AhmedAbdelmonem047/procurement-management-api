import { Type } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  ValidateNested,
} from "class-validator";
import { IsPositiveBigIntString } from "../../../common/validators/is-positive-bigint-string.validator.js";
import { CreatePurchaseOrderItemDto } from "./create-purchase-order-item.dto.js";

export class CreatePurchaseOrderDto {
  @ApiProperty({
    type: String,
    example: "3",
    description: "ID of an existing active supplier.",
  })
  @IsString()
  @IsPositiveBigIntString()
  supplierId!: string;

  @ApiProperty({
    type: [CreatePurchaseOrderItemDto],
    minItems: 1,
    maxItems: 100,
    description:
      "At least one unique product line. Each product must be present in the source requisition and offered by the selected supplier.",
    example: [
      { productId: "12", quantity: 25 },
      { productId: "18", quantity: 4 },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: CreatePurchaseOrderItemDto) => item?.productId, {
    message: "Each product may appear only once in a purchase order",
  })
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderItemDto)
  items!: CreatePurchaseOrderItemDto[];
}
