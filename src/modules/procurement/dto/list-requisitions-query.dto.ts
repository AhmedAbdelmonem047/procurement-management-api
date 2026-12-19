import { IsIn, IsOptional } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { PaginationQueryDto } from "../../../common/dto/pagination-query.dto.js";

const requisitionStatuses = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "cancelled",
] as const;

export class ListRequisitionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: String,
    enum: [...requisitionStatuses],
    description: "Filter requisitions by lifecycle status.",
  })
  @IsOptional()
  @IsIn([...requisitionStatuses])
  status?: (typeof requisitionStatuses)[number];

  @ApiPropertyOptional({
    type: String,
    enum: ["createdAt", "updatedAt", "status", "id"],
    default: "createdAt",
  })
  @IsOptional()
  @IsIn(["createdAt", "updatedAt", "status", "id"])
  sortBy?: "createdAt" | "updatedAt" | "status" | "id";
}
