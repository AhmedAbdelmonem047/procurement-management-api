import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class RefreshTokenDto {
  @ApiProperty({
    description: "The refresh JWT returned by registration/login/refresh.",
    maxLength: 8_192,
    writeOnly: true,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(8_192)
  refreshToken!: string;
}
