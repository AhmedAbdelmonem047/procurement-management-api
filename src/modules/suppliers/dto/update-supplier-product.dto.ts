import { PartialType, OmitType } from "@nestjs/swagger";
import { CreateSupplierProductDto } from "./create-supplier-product.dto.js";

export class UpdateSupplierProductDto extends PartialType(
  OmitType(CreateSupplierProductDto, ["productId"] as const),
  { skipNullProperties: false },
) {}
