import { Transform } from "class-transformer";
import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsNumber, Max, Min } from "class-validator";

export class UpdateRequisitionItemDto {
  @ApiProperty({
    type: Number,
    example: 25,
    minimum: 1,
    maximum: 2_147_483_647,
    description: "The updated requested quantity in whole units.",
  })
  @Transform(({ value }) =>
    typeof value === "string" && value.trim() !== "" ? Number(value) : value,
  )
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 0 })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  quantity!: number;
}
