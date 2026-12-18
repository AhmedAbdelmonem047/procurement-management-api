import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import type { ArgumentMetadata } from "@nestjs/common";
import { CreateSupplierProductDto } from "../src/modules/suppliers/dto/create-supplier-product.dto.js";
import { createAppValidationPipe } from "../src/common/pipes/app-validation.pipe.js";

// Nest types metatype as a constructable class, while JavaScript's BigInt
// constructor is intentionally non-constructable. Preserve the actual runtime
// BigInt value while bridging only this test metadata property's static type.
const BIGINT_METADATA_TYPE = BigInt as unknown as NonNullable<
  ArgumentMetadata["metatype"]
>;

test("global validation leaves BigInt route IDs for ParseBigIntPipe", async () => {
  const pipe = createAppValidationPipe();
  const rawId = "123";

  const result = await pipe.transform(rawId, {
    type: "param",
    metatype: BIGINT_METADATA_TYPE,
    data: "supplierId",
  });

  // The global pipe deliberately preserves the raw path string. The
  // parameter-level ParseBigIntPipe is responsible for parsing and validating.
  assert.equal(result, rawId);
});

test("global validation still transforms and validates DTO classes", async () => {
  const pipe = createAppValidationPipe();

  const result = await pipe.transform(
    {
      productId: "123",
      supplierSku: "  integration-sku  ",
      unitPrice: 132.5,
    },
    {
      type: "body",
      metatype: CreateSupplierProductDto,
    },
  );

  assert.ok(result instanceof CreateSupplierProductDto);
  assert.equal(result.productId, "123");
  assert.equal(result.supplierSku, "INTEGRATION-SKU");
  assert.equal(result.unitPrice, 132.5);
});

test("global validation continues rejecting invalid DTO payloads", async () => {
  const pipe = createAppValidationPipe();

  await assert.rejects(
    pipe.transform(
      {
        productId: "0",
        supplierSku: "",
        unitPrice: -1,
      },
      {
        type: "body",
        metatype: CreateSupplierProductDto,
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof BadRequestException);
      assert.equal(error.getStatus(), 400);
      return true;
    },
  );
});
