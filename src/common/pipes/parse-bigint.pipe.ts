import { BadRequestException, Injectable, PipeTransform } from "@nestjs/common";

@Injectable()
export class ParseBigIntPipe implements PipeTransform<string, bigint> {
  transform(value: string): bigint {
    if (
      typeof value !== "string" ||
      value.length > 19 ||
      !/^[1-9]\d*$/.test(value)
    ) {
      throw new BadRequestException("The ID must be a positive integer");
    }

    const id = BigInt(value);
    if (id > 9_223_372_036_854_775_807n) {
      throw new BadRequestException("The ID is outside the supported range");
    }

    return id;
  }
}
