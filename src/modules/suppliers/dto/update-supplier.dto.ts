import { Transform } from "class-transformer";
import { IsString, ValidateIf, MaxLength, MinLength } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

export class UpdateSupplierDto {
  @ApiPropertyOptional({
    type: String,
    example: "Nile Office Supplies",
    maxLength: 150,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name?: string;
}
