import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { GoodsReceiptsService } from "../src/modules/inventory/goods-receipts.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { createTestingService } from "./helpers/testing-module.js";
import type { CreateGoodsReceiptDto } from "../src/modules/inventory/dto/create-goods-receipt.dto.js";

type OrderLine = { productId: bigint; quantity: number };
type PreviousReceiptLine = {
  productId: bigint;
  quantityAccepted: number;
  quantityRejected: number;
};
type FailurePoint =
  "movement" | "balance" | "purchase-order-update" | "receipt-audit";
type IdempotencyFixture = {
  id: bigint;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  status: string;
  responseBody: Record<string, unknown> | null;
  expiresAt: Date;
};

type HarnessOptions = {
  actor?: { id: bigint; isActive: boolean } | null;
  order?: { id: bigint; status: string; items: OrderLine[] } | null;
  previousItems?: PreviousReceiptLine[];
  overReceiptTolerancePercent?: number;
  idempotencyTtlSeconds?: number;
  failure?: FailurePoint;
  readReceipt?: Record<string, unknown> | null;
};

const defaultOrder = {
  id: 77n,
  status: "approved",
  items: [{ productId: 12n, quantity: 5 }],
};

function receiptPayload(
  items: CreateGoodsReceiptDto["items"],
  overrides: Partial<CreateGoodsReceiptDto> = {},
): CreateGoodsReceiptDto {
  return {
    supplierDeliveryReference: "DELIVERY-EDGE-001",
    notes: "Targeted goods-receipt test",
    ...overrides,
    items,
  };
}

async function createHarness(options: HarnessOptions = {}) {
  const order = options.order === undefined ? defaultOrder : options.order;
  const actor =
    options.actor === undefined ? { id: 51n, isActive: true } : options.actor;
  const calls = {
    transactionStarted: 0,
    transactionCommitted: 0,
    actorLookups: 0,
    orderLookups: 0,
    receiptCreates: [] as Array<Record<string, unknown>>,
    movementRows: [] as Array<Record<string, unknown>>,
    balanceWrites: [] as Array<{ productId: bigint; quantity: bigint }>,
    balanceSql: [] as string[],
    orderTransitions: [] as Array<{ from: string; to: string; count: number }>,
    audits: [] as Array<Record<string, unknown>>,
    idempotencyUpdates: [] as Array<Record<string, unknown>>,
    expiredKeyResets: 0,
    receiptListQueries: [] as Array<Record<string, unknown>>,
    receiptDetailQueries: [] as Array<Record<string, unknown>>,
    rawQueries: [] as Array<{ sql: string; values: unknown[] }>,
  };

  let idempotencyRecord: IdempotencyFixture | null = null;

  const transaction = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ").replace(/\s+/g, " ").trim();
      calls.rawQueries.push({ sql, values });
      if (sql.toLowerCase().includes("insert into idempotency_records")) {
        if (idempotencyRecord) return [];
        idempotencyRecord = {
          id: 700n,
          operation: String(values[0]),
          idempotencyKey: String(values[1]),
          requestHash: String(values[2]),
          status: "processing",
          responseBody: null,
          expiresAt: values[3] as Date,
        };
        return [{ id: 700n }];
      }
      if (sql.toLowerCase().includes("from idempotency_records")) {
        return idempotencyRecord ? [{ id: idempotencyRecord.id }] : [];
      }
      return [];
    },
    $executeRaw: async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) => {
      const sql = strings.join(" ").replace(/\s+/g, " ").trim();
      if (sql.toLowerCase().includes("insert into inventory_balances")) {
        calls.balanceSql.push(sql);
        const write = {
          productId: values[0] as bigint,
          quantity: values[1] as bigint,
        };
        calls.balanceWrites.push(write);
        if (options.failure === "balance") {
          throw new Error("simulated inventory balance write failure");
        }
        return 1;
      }
      if (sql.toLowerCase().includes("update idempotency_records")) {
        calls.expiredKeyResets += 1;
        if (idempotencyRecord) {
          idempotencyRecord.requestHash = String(values[0]);
          idempotencyRecord.status = "processing";
          idempotencyRecord.responseBody = null;
          idempotencyRecord.expiresAt = values[2] as Date;
        }
        return 1;
      }
      throw new Error(`Unexpected raw SQL execution in test: ${sql}`);
    },
    user: {
      findUnique: async () => {
        calls.actorLookups += 1;
        return actor;
      },
    },
    purchaseOrder: {
      findUnique: async () => {
        calls.orderLookups += 1;
        return order;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { status: string };
        data: { status: string };
      }) => {
        const count = options.failure === "purchase-order-update" ? 0 : 1;
        calls.orderTransitions.push({
          from: where.status,
          to: data.status,
          count,
        });
        return { count };
      },
    },
    goodsReceiptItem: {
      findMany: async () => options.previousItems ?? [],
    },
    goodsReceipt: {
      create: async ({
        data,
      }: {
        data: {
          purchaseOrderId: bigint;
          receivedBy: bigint;
          supplierDeliveryReference: string | null;
          status: string;
          receivedAt: Date;
          postedAt: Date;
          notes: string | null;
          items: {
            create: Array<
              PreviousReceiptLine & { productId: bigint; notes: string | null }
            >;
          };
        };
      }) => {
        const createdAtIndex = calls.receiptCreates.length;
        calls.receiptCreates.push(data as unknown as Record<string, unknown>);
        const createdItems = data.items.create.map((item, index) => {
          const orderItem = order?.items.find(
            (candidate) => candidate.productId === item.productId,
          );
          return {
            id: BigInt(300 + index),
            productId: item.productId,
            quantityAccepted: item.quantityAccepted,
            quantityRejected: item.quantityRejected,
            notes: item.notes,
            product: {
              id: item.productId,
              sku: `SKU-${item.productId}`,
              name: `Product ${item.productId}`,
            },
            purchaseOrderItem: { quantity: orderItem?.quantity ?? 0 },
          };
        });
        return {
          id: BigInt(91 + createdAtIndex),
          purchaseOrderId: data.purchaseOrderId,
          receivedBy: data.receivedBy,
          supplierDeliveryReference: data.supplierDeliveryReference,
          status: data.status,
          receivedAt: data.receivedAt,
          postedAt: data.postedAt,
          notes: data.notes,
          items: createdItems,
        };
      },
      findUnique: async (args: Record<string, unknown>) => {
        calls.receiptDetailQueries.push(args);
        return options.readReceipt ?? null;
      },
      findMany: async (args: Record<string, unknown>) => {
        calls.receiptListQueries.push(args);
        return options.readReceipt ? [options.readReceipt] : [];
      },
    },
    inventoryMovement: {
      createMany: async ({
        data,
      }: {
        data: Array<Record<string, unknown>>;
      }) => {
        calls.movementRows.push(...data);
        if (options.failure === "movement") {
          throw new Error("simulated inventory movement write failure");
        }
        return { count: data.length };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        calls.audits.push(data);
        if (
          options.failure === "receipt-audit" &&
          data.action === "goods_receipt.posted"
        ) {
          throw new Error("simulated goods-receipt audit failure");
        }
        return data;
      },
    },
    idempotencyRecord: {
      findUnique: async () => idempotencyRecord,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        calls.idempotencyUpdates.push(data);
        if (idempotencyRecord) {
          idempotencyRecord.status = String(data.status);
          idempotencyRecord.responseBody = data.responseBody as Record<
            string,
            unknown
          >;
        }
        return idempotencyRecord;
      },
    },
  };

  const prisma = {
    ...transaction,
    $transaction: async <T>(
      callback: (tx: typeof transaction) => Promise<T>,
    ) => {
      calls.transactionStarted += 1;
      const idempotencySnapshot = idempotencyRecord
        ? { ...idempotencyRecord }
        : null;
      try {
        const result = await callback(transaction);
        calls.transactionCommitted += 1;
        return result;
      } catch (error) {
        idempotencyRecord = idempotencySnapshot;
        throw error;
      }
    },
  };
  const config = {
    get<T>(key: string): T | undefined {
      const values: Record<string, unknown> = {
        GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT:
          options.overReceiptTolerancePercent ?? 0,
        IDEMPOTENCY_KEY_TTL_SECONDS: options.idempotencyTtlSeconds ?? 86_400,
      };
      return values[key] as T | undefined;
    },
  };

  const service = await createTestingService(
    GoodsReceiptsService,
    [
      { provide: PrismaService, useValue: prisma as never },
      { provide: ConfigService, useValue: config as unknown as ConfigService },
    ],
    [PrismaService, ConfigService],
  );

  return {
    service,
    calls,
    getIdempotency: () => idempotencyRecord,
    setIdempotencyState: (status: string, expiresAt?: Date) => {
      if (!idempotencyRecord) throw new Error("No idempotency record exists");
      idempotencyRecord.status = status;
      idempotencyRecord.responseBody = null;
      if (expiresAt) idempotencyRecord.expiresAt = expiresAt;
    },
  };
}

describe("Goods receipt service edge cases", () => {
  test("rejects missing or inactive receivers before locking or reading the purchase order", async () => {
    for (const actor of [null, { id: 51n, isActive: false }]) {
      const harness = await createHarness({ actor });
      await assert.rejects(
        harness.service.submit(
          77n,
          receiptPayload([
            { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
          ]),
          51n,
          "receiver-validation-key",
        ),
        NotFoundException,
      );
      assert.equal(harness.calls.orderLookups, 0);
      assert.equal(harness.calls.receiptCreates.length, 0);
      assert.equal(harness.calls.movementRows.length, 0);
      assert.equal(harness.calls.transactionCommitted, 0);
    }
  });

  test("rejects non-receivable purchase-order states and products outside the order before writing", async () => {
    const invalidStatus = await createHarness({
      order: { ...defaultOrder, status: "pending_approval" },
    });
    await assert.rejects(
      invalidStatus.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        "invalid-po-state-key",
      ),
      ConflictException,
    );
    assert.equal(invalidStatus.calls.receiptCreates.length, 0);

    const unknownProduct = await createHarness();
    await assert.rejects(
      unknownProduct.service.submit(
        77n,
        receiptPayload([
          { productId: "999", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        "unknown-order-product-key",
      ),
      /Every receipt item must reference a product on the selected purchase order/i,
    );
    assert.equal(unknownProduct.calls.receiptCreates.length, 0);
    assert.equal(unknownProduct.calls.movementRows.length, 0);
    assert.equal(unknownProduct.calls.balanceWrites.length, 0);
  });

  test("rejects duplicate products in one receipt before opening a transaction", async () => {
    const harness = await createHarness();
    await assert.rejects(
      harness.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        "duplicate-product-lines-key",
      ),
      /Each purchase-order product may appear only once/i,
    );
    assert.equal(harness.calls.transactionStarted, 0);
  });

  test("rejects an empty purchase order and a future receipt timestamp before creating a receipt", async () => {
    const emptyOrder = await createHarness({
      order: { id: 77n, status: "approved", items: [] },
    });
    await assert.rejects(
      emptyOrder.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        "empty-purchase-order-key",
      ),
      ConflictException,
    );
    assert.equal(emptyOrder.calls.receiptCreates.length, 0);

    const futureReceipt = await createHarness();
    await assert.rejects(
      futureReceipt.service.submit(
        77n,
        receiptPayload(
          [{ productId: "12", quantityAccepted: 1, quantityRejected: 0 }],
          { receivedAt: "2099-01-01T00:00:00.000Z" },
        ),
        51n,
        "future-receipt-timestamp-key",
      ),
      /Receipt time cannot be in the future/i,
    );
    assert.equal(futureReceipt.calls.receiptCreates.length, 0);
    assert.equal(futureReceipt.calls.movementRows.length, 0);
    assert.equal(futureReceipt.calls.transactionCommitted, 0);
    assert.equal(futureReceipt.getIdempotency(), null);
  });

  test("rejects a missing idempotency key and invalid purchase-order ID before opening a transaction", async () => {
    const missingKey = await createHarness();
    await assert.rejects(
      missingKey.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        undefined,
      ),
      /Idempotency-Key header is required/i,
    );
    assert.equal(missingKey.calls.transactionStarted, 0);

    const invalidOrderId = await createHarness();
    await assert.rejects(
      invalidOrderId.service.submit(
        0n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
        ]),
        51n,
        "invalid-order-id-key",
      ),
      /Purchase order ID is outside the supported range/i,
    );
    assert.equal(invalidOrderId.calls.transactionStarted, 0);
  });

  test("records an all-rejected delivery without creating inventory movements or increasing stock", async () => {
    const harness = await createHarness({
      order: { ...defaultOrder, status: "issued" },
    });
    const result = (await harness.service.submit(
      77n,
      receiptPayload([
        { productId: "12", quantityAccepted: 0, quantityRejected: 5 },
      ]),
      51n,
      "all-rejected-delivery-key",
    )) as {
      status: string;
      items: Array<{ quantityAccepted: number; quantityRejected: number }>;
    };

    assert.equal(result.status, "posted");
    assert.equal(result.items[0]?.quantityAccepted, 0);
    assert.equal(result.items[0]?.quantityRejected, 5);
    assert.equal(harness.calls.receiptCreates.length, 1);
    assert.equal(harness.calls.movementRows.length, 0);
    assert.equal(harness.calls.balanceWrites.length, 0);
    assert.deepEqual(
      harness.calls.orderTransitions.map(({ from, to }) => ({ from, to })),
      [{ from: "issued", to: "received" }],
    );
    const receiptAudit = harness.calls.audits.find(
      (entry) => entry.action === "goods_receipt.posted",
    );
    assert.deepEqual(receiptAudit?.newValues, {
      purchaseOrderId: "77",
      status: "posted",
      acceptedItemCount: 0,
      itemCount: 1,
    });
  });

  test("creates one positive movement per accepted line and increments each product balance by accepted quantity only", async () => {
    const harness = await createHarness({
      order: {
        id: 77n,
        status: "issued",
        items: [
          { productId: 12n, quantity: 10 },
          { productId: 22n, quantity: 10 },
        ],
      },
    });

    await harness.service.submit(
      77n,
      receiptPayload([
        { productId: "22", quantityAccepted: 2, quantityRejected: 1 },
        { productId: "12", quantityAccepted: 4, quantityRejected: 0 },
      ]),
      51n,
      "multi-product-inventory-key",
    );

    assert.deepEqual(
      harness.calls.movementRows.map((row) => ({
        productId: row.productId,
        movementType: row.movementType,
        quantityDelta: row.quantityDelta,
        goodsReceiptItemId: row.goodsReceiptItemId,
        performedBy: row.performedBy,
      })),
      [
        {
          productId: 22n,
          movementType: "receipt",
          quantityDelta: 2n,
          goodsReceiptItemId: 300n,
          performedBy: 51n,
        },
        {
          productId: 12n,
          movementType: "receipt",
          quantityDelta: 4n,
          goodsReceiptItemId: 301n,
          performedBy: 51n,
        },
      ],
    );
    assert.deepEqual(harness.calls.balanceWrites, [
      { productId: 22n, quantity: 2n },
      { productId: 12n, quantity: 4n },
    ]);
    assert.ok(
      harness.calls.balanceSql.every(
        (sql) =>
          /ON CONFLICT \(product_id\)/i.test(sql) &&
          /quantity_on_hand = inventory_balances\.quantity_on_hand \+ EXCLUDED\.quantity_on_hand/i.test(
            sql,
          ),
      ),
      "balance writes must atomically add accepted units instead of replacing the existing balance",
    );
    const lockedProductIds = harness.calls.rawQueries
      .filter(({ sql }) => sql.toLowerCase().includes("from products"))
      .map(({ values }) => values[0]);
    assert.deepEqual(lockedProductIds, [12n, 22n]);
  });

  test("moves an issued order to partially received, then moves it to received when all remaining quantities are accounted for", async () => {
    const first = await createHarness({
      order: {
        id: 77n,
        status: "issued",
        items: [
          { productId: 12n, quantity: 5 },
          { productId: 13n, quantity: 4 },
        ],
      },
    });
    await first.service.submit(
      77n,
      receiptPayload([
        { productId: "12", quantityAccepted: 2, quantityRejected: 0 },
      ]),
      51n,
      "partial-receipt-step-one",
    );
    assert.deepEqual(
      first.calls.orderTransitions.map(({ from, to }) => ({ from, to })),
      [{ from: "issued", to: "partially_received" }],
    );

    const second = await createHarness({
      order: {
        id: 77n,
        status: "partially_received",
        items: [
          { productId: 12n, quantity: 5 },
          { productId: 13n, quantity: 4 },
        ],
      },
      previousItems: [
        { productId: 12n, quantityAccepted: 2, quantityRejected: 0 },
      ],
    });
    await second.service.submit(
      77n,
      receiptPayload([
        { productId: "12", quantityAccepted: 3, quantityRejected: 0 },
        { productId: "13", quantityAccepted: 4, quantityRejected: 0 },
      ]),
      51n,
      "partial-receipt-step-two",
    );
    assert.deepEqual(
      second.calls.orderTransitions.map(({ from, to }) => ({ from, to })),
      [{ from: "partially_received", to: "received" }],
    );
  });

  test("counts previously rejected units toward the cumulative over-receipt limit", async () => {
    const harness = await createHarness({
      overReceiptTolerancePercent: 20,
      previousItems: [
        { productId: 12n, quantityAccepted: 0, quantityRejected: 4 },
      ],
    });

    await assert.rejects(
      harness.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 1, quantityRejected: 2 },
        ]),
        51n,
        "rejected-units-count-toward-limit",
      ),
      ConflictException,
    );
    assert.equal(harness.calls.receiptCreates.length, 0);
    assert.equal(harness.calls.movementRows.length, 0);
    assert.equal(harness.calls.balanceWrites.length, 0);
  });

  test("does not complete a receipt when the conditional purchase-order status update loses a race", async () => {
    const harness = await createHarness({
      order: { ...defaultOrder, status: "issued" },
      failure: "purchase-order-update",
    });

    await assert.rejects(
      harness.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 5, quantityRejected: 0 },
        ]),
        51n,
        "stale-purchase-order-state-key",
      ),
      ConflictException,
    );
    assert.equal(harness.calls.receiptCreates.length, 1);
    assert.equal(harness.calls.movementRows.length, 1);
    assert.equal(harness.calls.balanceWrites.length, 1);
    assert.equal(harness.calls.audits.length, 0);
    assert.equal(harness.calls.idempotencyUpdates.length, 0);
    assert.equal(harness.calls.transactionCommitted, 0);
  });

  test("does not advance the purchase order when an inventory balance write fails after movement creation", async () => {
    const harness = await createHarness({
      order: { ...defaultOrder, status: "issued" },
      failure: "balance",
    });

    await assert.rejects(
      harness.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 2, quantityRejected: 0 },
        ]),
        51n,
        "balance-write-failure-key",
      ),
      /simulated inventory balance write failure/i,
    );
    assert.equal(harness.calls.movementRows.length, 1);
    assert.equal(harness.calls.balanceWrites.length, 1);
    assert.equal(harness.calls.orderTransitions.length, 0);
    assert.equal(harness.calls.audits.length, 0);
    assert.equal(harness.calls.idempotencyUpdates.length, 0);
    assert.equal(harness.calls.transactionCommitted, 0);
  });

  test("does not complete idempotency when the receipt audit write fails after inventory work", async () => {
    const harness = await createHarness({
      order: { ...defaultOrder, status: "issued" },
      failure: "receipt-audit",
    });

    await assert.rejects(
      harness.service.submit(
        77n,
        receiptPayload([
          { productId: "12", quantityAccepted: 5, quantityRejected: 0 },
        ]),
        51n,
        "receipt-audit-failure-key",
      ),
      /simulated goods-receipt audit failure/i,
    );
    assert.equal(harness.calls.movementRows.length, 1);
    assert.equal(harness.calls.balanceWrites.length, 1);
    assert.equal(harness.calls.idempotencyUpdates.length, 0);
    assert.equal(harness.calls.transactionCommitted, 0);
  });

  test("returns conflict for an unexpired idempotency key that is still processing", async () => {
    const harness = await createHarness();
    const payload = receiptPayload([
      { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
    ]);
    await harness.service.submit(
      77n,
      payload,
      51n,
      "processing-idempotency-key",
    );
    harness.setIdempotencyState("processing");

    await assert.rejects(
      harness.service.submit(77n, payload, 51n, "processing-idempotency-key"),
      ConflictException,
    );
    assert.equal(harness.calls.receiptCreates.length, 1);
    assert.equal(harness.calls.idempotencyUpdates.length, 1);
  });

  test("allows an expired idempotency key to be claimed again", async () => {
    const harness = await createHarness();
    const payload = receiptPayload([
      { productId: "12", quantityAccepted: 1, quantityRejected: 0 },
    ]);
    await harness.service.submit(77n, payload, 51n, "expired-idempotency-key");
    harness.setIdempotencyState(
      "completed",
      new Date("2000-01-01T00:00:00.000Z"),
    );

    await harness.service.submit(77n, payload, 51n, "expired-idempotency-key");

    assert.equal(harness.calls.expiredKeyResets, 1);
    assert.equal(harness.calls.receiptCreates.length, 2);
    assert.equal(harness.calls.idempotencyUpdates.length, 2);
    assert.equal(harness.getIdempotency()?.status, "completed");
  });

  test("findForPurchaseOrder verifies the order and requests receipts in receivedAt/id descending order", async () => {
    const receipt = { id: 91n, status: "posted" };
    const harness = await createHarness({ readReceipt: receipt });

    const result = await harness.service.findForPurchaseOrder(77n);

    assert.deepEqual(result, [receipt]);
    assert.equal(harness.calls.orderLookups, 1);
    assert.deepEqual(harness.calls.receiptListQueries[0]?.where, {
      purchaseOrderId: 77n,
    });
    assert.deepEqual(harness.calls.receiptListQueries[0]?.orderBy, [
      { receivedAt: "desc" },
      { id: "desc" },
    ]);
  });

  test("findOne returns the matching receipt with its detail lookup", async () => {
    const receipt = { id: 91n, status: "posted" };
    const harness = await createHarness({ readReceipt: receipt });

    assert.deepEqual(await harness.service.findOne(91n), receipt);
    assert.equal(harness.calls.receiptDetailQueries.length, 1);
  });

  test("findForPurchaseOrder and findOne return not found for missing records", async () => {
    const missingOrder = await createHarness({ order: null });
    await assert.rejects(
      missingOrder.service.findForPurchaseOrder(77n),
      NotFoundException,
    );

    const missingReceipt = await createHarness({ readReceipt: null });
    await assert.rejects(
      missingReceipt.service.findOne(91n),
      NotFoundException,
    );
  });
});
