import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { CreateGoodsReceiptDto } from "../src/modules/inventory/dto/create-goods-receipt.dto.js";

const validationPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  forbidUnknownValues: true,
  transformOptions: {
    enableImplicitConversion: false,
  },
});

async function validateBody<T>(
  value: unknown,
  metatype: new () => T,
): Promise<T> {
  return validationPipe.transform(value, {
    type: "body",
    metatype,
    data: undefined,
  }) as Promise<T>;
}

const validReceipt = {
  supplierDeliveryReference: "DELIVERY-2026-0041",
  receivedAt: "2026-12-17T10:30:00.000Z",
  notes: "Received at dock 2",
  items: [
    {
      productId: "12",
      quantityAccepted: 18,
      quantityRejected: 2,
      notes: "Two units were damaged",
    },
  ],
};

test("goods-receipt DTO accepts a valid delivery and validates nested item objects", async () => {
  const result = await validateBody(validReceipt, CreateGoodsReceiptDto);

  assert.equal(result.supplierDeliveryReference, "DELIVERY-2026-0041");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.productId, "12");
  assert.equal(result.items[0]?.quantityAccepted, 18);
  assert.equal(result.items[0]?.quantityRejected, 2);
});

test("goods-receipt DTO rejects duplicate products and invalid product identifiers", async () => {
  await assert.rejects(
    validateBody(
      {
        ...validReceipt,
        items: [
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
          { productId: "12", quantityAccepted: 2, quantityRejected: 0 },
        ],
      },
      CreateGoodsReceiptDto,
    ),
    BadRequestException,
  );

  for (const productId of [
    "0",
    "-1",
    "01",
    "1.5",
    "not-a-bigint",
    "9".repeat(20),
  ]) {
    await assert.rejects(
      validateBody(
        {
          ...validReceipt,
          items: [{ productId, quantityAccepted: 1, quantityRejected: 0 }],
        },
        CreateGoodsReceiptDto,
      ),
      BadRequestException,
    );
  }
});

test("goods-receipt DTO rejects negative, fractional, string, and out-of-range quantities", async () => {
  const invalidQuantities = [
    { quantityAccepted: -1, quantityRejected: 0 },
    { quantityAccepted: 1.5, quantityRejected: 0 },
    { quantityAccepted: "2", quantityRejected: 0 },
    { quantityAccepted: 2_147_483_648, quantityRejected: 0 },
    { quantityAccepted: 0, quantityRejected: -1 },
  ];

  for (const quantities of invalidQuantities) {
    await assert.rejects(
      validateBody(
        {
          ...validReceipt,
          items: [{ productId: "12", ...quantities }],
        },
        CreateGoodsReceiptDto,
      ),
      BadRequestException,
    );
  }
});

test("goods-receipt DTO rejects empty, oversized, and duplicate-free over-limit item arrays", async () => {
  await assert.rejects(
    validateBody({ ...validReceipt, items: [] }, CreateGoodsReceiptDto),
    BadRequestException,
  );
  await assert.rejects(
    validateBody(
      {
        ...validReceipt,
        items: Array.from({ length: 101 }, (_, index) => ({
          productId: String(index + 1),
          quantityAccepted: 1,
          quantityRejected: 0,
        })),
      },
      CreateGoodsReceiptDto,
    ),
    BadRequestException,
  );
  await assert.rejects(
    validateBody({ ...validReceipt, items: undefined }, CreateGoodsReceiptDto),
    BadRequestException,
  );
});

test("goods-receipt DTO rejects invalid timestamps, oversized text, and caller-controlled fields", async () => {
  await assert.rejects(
    validateBody(
      { ...validReceipt, receivedAt: "not-a-date" },
      CreateGoodsReceiptDto,
    ),
    BadRequestException,
  );
  await assert.rejects(
    validateBody(
      { ...validReceipt, supplierDeliveryReference: "R".repeat(101) },
      CreateGoodsReceiptDto,
    ),
    BadRequestException,
  );
  await assert.rejects(
    validateBody({ ...validReceipt, status: "posted" }, CreateGoodsReceiptDto),
    BadRequestException,
  );
  await assert.rejects(
    validateBody(
      {
        ...validReceipt,
        items: [
          {
            productId: "12",
            quantityAccepted: 1,
            quantityRejected: 0,
            movementType: "adjustment",
          },
        ],
      },
      CreateGoodsReceiptDto,
    ),
    BadRequestException,
  );
});
