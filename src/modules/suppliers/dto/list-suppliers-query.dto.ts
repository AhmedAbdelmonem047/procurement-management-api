import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { PaginationQueryDto } from "../../../common/dto/pagination-query.dto.js";

export class ListSuppliersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ type: String, description: "Search supplier names." })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  search?: string;

  @ApiPropertyOptional({ type: Boolean, enum: [true, false] })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: String,
    enum: ["name", "createdAt", "updatedAt"],
  })
  @IsOptional()
  @IsIn(["name", "createdAt", "updatedAt"])
  sortBy?: "name" | "createdAt" | "updatedAt";
}
