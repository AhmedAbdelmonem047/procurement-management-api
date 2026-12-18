import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConflictException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { GoodsReceiptsService } from "../src/modules/inventory/goods-receipts.service.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { createTestingService } from "./helpers/testing-module.js";
import type { CreateGoodsReceiptDto } from "../src/modules/inventory/dto/create-goods-receipt.dto.js";

const basePayload: CreateGoodsReceiptDto = {
  supplierDeliveryReference: "DELIVERY-TEST-001",
  notes: "Received at warehouse dock 2",
  items: [
    {
      productId: "12",
      quantityAccepted: 3,
      quantityRejected: 2,
      notes: "Two units damaged",
    },
  ],
};

async function createServiceHarness(options?: {
  previousItems?: Array<{
    productId: bigint;
    quantityAccepted: number;
    quantityRejected: number;
  }>;
  failMovementInsert?: boolean;
  orderStatus?: string;
  overReceiptTolerancePercent?: number;
}) {
  const calls = {
    receiptCreate: 0,
    movementCreateMany: 0,
    balanceUpsert: 0,
    orderTransitions: [] as Array<{ from: string; to: string }>,
    audits: [] as unknown[],
    idempotencyUpdate: 0,
    committedTransactions: 0,
  };
  const persisted = {
    receiptCreated: false,
    movementCount: 0,
    balanceWriteCount: 0,
    idempotencyCompleted: false,
  };
  let storedIdempotency: {
    id: bigint;
    operation: string;
    idempotencyKey: string;
    requestHash: string;
    status: string;
    responseBody: Record<string, unknown> | null;
    expiresAt: Date;
  } | null = null;

  const receiptDate = new Date("2026-12-17T10:30:00.000Z");
  const receiptResult = {
    id: 91n,
    purchaseOrderId: 77n,
    receivedBy: 51n,
    supplierDeliveryReference: "DELIVERY-TEST-001",
    status: "posted",
    receivedAt: receiptDate,
    postedAt: new Date("2026-12-17T10:31:00.000Z"),
    notes: "Received at warehouse dock 2",
    items: [
      {
        id: 301n,
        productId: 12n,
        quantityAccepted: 3,
        quantityRejected: 2,
        notes: "Two units damaged",
        product: { id: 12n, sku: "PAPER-A4", name: "A4 Copy Paper" },
        purchaseOrderItem: { quantity: 5 },
      },
    ],
  };

  const transaction = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ").toLowerCase();
      if (sql.includes("insert into idempotency_records")) {
        if (storedIdempotency) return [];
        storedIdempotency = {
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
      if (sql.includes("select id") && sql.includes("idempotency_records")) {
        return storedIdempotency ? [{ id: storedIdempotency.id }] : [];
      }
      return [];
    },
    $executeRaw: async () => {
      calls.balanceUpsert += 1;
      return 1;
    },
    user: {
      findUnique: async () => ({ id: 51n, isActive: true }),
    },
    purchaseOrder: {
      findUnique: async () => ({
        id: 77n,
        status: options?.orderStatus ?? "approved",
        items: [{ productId: 12n, quantity: 5 }],
      }),
      updateMany: async ({
        where,
        data,
      }: {
        where: { status: string };
        data: { status: string };
      }) => {
        calls.orderTransitions.push({ from: where.status, to: data.status });
        return { count: 1 };
      },
    },
    goodsReceiptItem: {
      findMany: async () => options?.previousItems ?? [],
    },
    goodsReceipt: {
      create: async () => {
        calls.receiptCreate += 1;
        return receiptResult;
      },
      findUnique: async () => receiptResult,
      findMany: async () => [receiptResult],
    },
    inventoryMovement: {
      createMany: async () => {
        calls.movementCreateMany += 1;
        if (options?.failMovementInsert) {
          throw new Error("simulated inventory movement write failure");
        }
        return { count: 1 };
      },
    },
    auditLog: {
      create: async (input: unknown) => {
        calls.audits.push(input);
        return input;
      },
    },
    idempotencyRecord: {
      findUnique: async () => storedIdempotency,
      update: async ({
        data,
      }: {
        data: { status: string; responseBody: Record<string, unknown> };
      }) => {
        calls.idempotencyUpdate += 1;
        if (storedIdempotency) {
          storedIdempotency.status = data.status;
          storedIdempotency.responseBody = data.responseBody;
        }
        return storedIdempotency;
      },
    },
  };

  const prisma = {
    $transaction: async <T>(
      callback: (tx: typeof transaction) => Promise<T>,
    ) => {
      const idempotencySnapshot = storedIdempotency
        ? { ...storedIdempotency }
        : null;
      try {
        const result = await callback(transaction);
        calls.committedTransactions += 1;
        persisted.receiptCreated ||= calls.receiptCreate > 0;
        persisted.movementCount += calls.movementCreateMany;
        persisted.balanceWriteCount += calls.balanceUpsert;
        persisted.idempotencyCompleted ||= calls.idempotencyUpdate > 0;
        return result;
      } catch (error) {
        // Model the interactive transaction's atomic commit boundary: staged
        // writes and the inserted idempotency claim are discarded on failure.
        storedIdempotency = idempotencySnapshot;
        throw error;
      }
    },
  };
  const config = {
    get<T>(key: string): T | undefined {
      const values: Record<string, unknown> = {
        GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT:
          options?.overReceiptTolerancePercent ?? 0,
        IDEMPOTENCY_KEY_TTL_SECONDS: 86_400,
      };
      return values[key] as T | undefined;
    },
  };

  return {
    service: await createTestingService(
      GoodsReceiptsService,
      [
        { provide: PrismaService, useValue: prisma as never },
        {
          provide: ConfigService,
          useValue: config as unknown as ConfigService,
        },
      ],
      [PrismaService, ConfigService],
    ),
    calls,
    persisted,
    getIdempotency: () => storedIdempotency,
  };
}

describe("Goods receipt submission", () => {
  test("posts receipt items, appends accepted inventory, updates stock, and closes the order atomically", async () => {
    const harness = await createServiceHarness();
    const result = (await harness.service.submit(
      77n,
      basePayload,
      51n,
      "receipt-key-001",
    )) as {
      id: string;
      status: string;
      items: Array<{ quantityAccepted: number }>;
    };

    assert.equal(result.id, "91");
    assert.equal(result.status, "posted");
    assert.equal(result.items[0]?.quantityAccepted, 3);
    assert.equal(harness.calls.receiptCreate, 1);
    assert.equal(harness.calls.movementCreateMany, 1);
    assert.equal(harness.calls.balanceUpsert, 1);
    assert.deepEqual(harness.calls.orderTransitions, [
      { from: "approved", to: "issued" },
      { from: "issued", to: "received" },
    ]);
    assert.equal(harness.calls.idempotencyUpdate, 1);
    assert.equal(harness.calls.committedTransactions, 1);
    assert.equal(harness.getIdempotency()?.status, "completed");
  });

  test("replays the stored response for an identical key and payload", async () => {
    const harness = await createServiceHarness();
    const first = await harness.service.submit(
      77n,
      basePayload,
      51n,
      "receipt-key-replay",
    );
    const second = await harness.service.submit(
      77n,
      basePayload,
      51n,
      "receipt-key-replay",
    );

    assert.deepEqual(second, first);
    assert.equal(harness.calls.receiptCreate, 1);
    assert.equal(harness.calls.movementCreateMany, 1);
    assert.equal(harness.calls.idempotencyUpdate, 1);
  });

  test("rejects reuse of an unexpired key with a different request fingerprint", async () => {
    const harness = await createServiceHarness();
    await harness.service.submit(
      77n,
      basePayload,
      51n,
      "receipt-key-fingerprint",
    );

    await assert.rejects(
      harness.service.submit(
        77n,
        {
          ...basePayload,
          items: [
            {
              ...basePayload.items[0]!,
              quantityAccepted: 2,
              quantityRejected: 3,
            },
          ],
        },
        51n,
        "receipt-key-fingerprint",
      ),
      ConflictException,
    );
    assert.equal(harness.calls.receiptCreate, 1);
  });

  test("rejects cumulative over-receipt beyond the configured limit", async () => {
    const harness = await createServiceHarness({
      previousItems: [
        { productId: 12n, quantityAccepted: 4, quantityRejected: 0 },
      ],
    });

    await assert.rejects(
      harness.service.submit(77n, basePayload, 51n, "receipt-key-overage"),
      ConflictException,
    );
    assert.equal(harness.calls.receiptCreate, 0);
    assert.equal(harness.calls.movementCreateMany, 0);
  });

  test("allows cumulative over-receipt on a received order only within the configured tolerance", async () => {
    const harness = await createServiceHarness({
      orderStatus: "received",
      overReceiptTolerancePercent: 20,
      previousItems: [
        { productId: 12n, quantityAccepted: 5, quantityRejected: 0 },
      ],
    });

    const result = await harness.service.submit(
      77n,
      {
        ...basePayload,
        items: [{ productId: "12", quantityAccepted: 1, quantityRejected: 0 }],
      },
      51n,
      "receipt-key-tolerance",
    );

    assert.equal((result as { status: string }).status, "posted");
    assert.equal(harness.calls.receiptCreate, 1);
    assert.deepEqual(harness.calls.orderTransitions, []);
    assert.equal(harness.calls.balanceUpsert, 1);
  });

  test("does not commit receipt or idempotency response when an inventory write fails", async () => {
    const harness = await createServiceHarness({ failMovementInsert: true });

    await assert.rejects(
      harness.service.submit(77n, basePayload, 51n, "receipt-key-rollback"),
      /simulated inventory movement write failure/,
    );
    assert.equal(harness.calls.receiptCreate, 1);
    assert.equal(harness.calls.idempotencyUpdate, 0);
    assert.equal(harness.calls.committedTransactions, 0);
    assert.deepEqual(harness.persisted, {
      receiptCreated: false,
      movementCount: 0,
      balanceWriteCount: 0,
      idempotencyCompleted: false,
    });
    assert.equal(harness.getIdempotency(), null);
  });

  test("rejects a line total that would overflow the database INTEGER check", async () => {
    const harness = await createServiceHarness();
    await assert.rejects(
      harness.service.submit(
        77n,
        {
          ...basePayload,
          items: [
            {
              productId: "12",
              quantityAccepted: 2_147_483_647,
              quantityRejected: 1,
            },
          ],
        },
        51n,
        "receipt-key-integer-overflow",
      ),
      /sum of accepted and rejected quantities/i,
    );
    assert.equal(harness.calls.committedTransactions, 0);
  });

  test("rejects a line with no accepted or rejected quantity before opening a transaction", async () => {
    const harness = await createServiceHarness();
    await assert.rejects(
      harness.service.submit(
        77n,
        {
          ...basePayload,
          items: [
            { productId: "12", quantityAccepted: 0, quantityRejected: 0 },
          ],
        },
        51n,
        "receipt-key-empty-line",
      ),
      /at least one accepted or rejected unit/i,
    );
    assert.equal(harness.calls.committedTransactions, 0);
  });
});
