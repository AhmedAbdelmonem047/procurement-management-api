import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  ValidateIf,
  MaxLength,
  MinLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CreateSupplierContactDto {
  @ApiProperty({ type: String, example: "Mona Hassan", maxLength: 150 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({
    type: String,
    example: "mona@example.com",
    maxLength: 254,
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({
    type: String,
    example: "+20 100 123 4567",
    maxLength: 30,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  phone?: string | null;

  @ApiPropertyOptional({
    type: String,
    example: "Account Manager",
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  jobTitle?: string | null;

  @ApiPropertyOptional({ type: Boolean, default: false })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isPrimary?: boolean;
}
