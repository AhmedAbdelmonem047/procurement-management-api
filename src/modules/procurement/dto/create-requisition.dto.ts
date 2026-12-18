import { Type } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  ValidateNested,
} from "class-validator";
import { CreateRequisitionItemDto } from "./create-requisition-item.dto.js";

export class CreateRequisitionDto {
  @ApiProperty({
    type: [CreateRequisitionItemDto],
    minItems: 1,
    maxItems: 100,
    description:
      "At least one line item. A product may appear only once per requisition.",
    example: [
      { productId: "12", quantity: 25 },
      { productId: "18", quantity: 4 },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: CreateRequisitionItemDto) => item?.productId, {
    message: "Each product may appear only once in a requisition",
  })
  @ValidateNested({ each: true })
  @Type(() => CreateRequisitionItemDto)
  items!: CreateRequisitionItemDto[];
}
