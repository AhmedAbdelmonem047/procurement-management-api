import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { PaginationQueryDto } from "../../../common/dto/pagination-query.dto.js";

export class ListSupplierProductsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: String,
    description: "Search supplier SKU, product SKU, or product name.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({
    type: String,
    enum: ["supplierSku", "unitPrice", "createdAt", "updatedAt"],
  })
  @IsOptional()
  @IsIn(["supplierSku", "unitPrice", "createdAt", "updatedAt"])
  sortBy?: "supplierSku" | "unitPrice" | "createdAt" | "updatedAt";
}
