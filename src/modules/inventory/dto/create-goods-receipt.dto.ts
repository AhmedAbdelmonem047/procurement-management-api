import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { CreateGoodsReceiptItemDto } from "./create-goods-receipt-item.dto.js";

export class CreateGoodsReceiptDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: 100,
    example: "DELIVERY-2026-0041",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  supplierDeliveryReference?: string;

  @ApiPropertyOptional({
    type: String,
    format: "date-time",
    description:
      "Optional supplier receiving timestamp. Defaults to server time.",
  })
  @IsOptional()
  @IsDateString()
  receivedAt?: string;

  @ApiPropertyOptional({ type: String, maxLength: 2_000 })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;

  @ApiProperty({
    type: [CreateGoodsReceiptItemDto],
    minItems: 1,
    maxItems: 100,
    description:
      "Unique purchase-order products with accepted and rejected quantities. A submission is posted atomically.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: CreateGoodsReceiptItemDto) => item?.productId, {
    message: "Each purchase-order product may appear only once in a receipt",
  })
  @ValidateNested({ each: true })
  @Type(() => CreateGoodsReceiptItemDto)
  items!: CreateGoodsReceiptItemDto[];
}
