import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { PaginationQueryDto } from "../../../common/dto/pagination-query.dto.js";

export class ListProductsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: String,
    description: "Search product SKU or name.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ type: String, description: "Filter by category ID." })
  @IsOptional()
  @IsString()
  @MaxLength(19)
  @Matches(/^[1-9]\d*$/)
  categoryId?: string;

  @ApiPropertyOptional({ type: Boolean, enum: [true, false] })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: String,
    enum: ["sku", "name", "unitPrice", "createdAt", "updatedAt"],
  })
  @IsOptional()
  @IsIn(["sku", "name", "unitPrice", "createdAt", "updatedAt"])
  sortBy?: "sku" | "name" | "unitPrice" | "createdAt" | "updatedAt";
}
