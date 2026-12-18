import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { SupplierProductsService } from "../src/modules/suppliers/supplier-products.service.js";

function createPrismaStub(transaction: object): PrismaService {
  return {
    $transaction: async (callback: (tx: typeof transaction) => unknown) =>
      callback(transaction),
  } as unknown as PrismaService;
}

function createTransaction() {
  let supplierReadCompleted = false;
  let productReadStartedBeforeSupplierCompleted = false;

  const transaction = {
    $queryRaw: async () => [],
    supplier: {
      findUnique: async () => {
        // Yield once so Promise.all would start the product query before this
        // supplier query has completed.
        await Promise.resolve();
        supplierReadCompleted = true;
        return { isActive: true };
      },
    },
    product: {
      findUnique: async () => {
        productReadStartedBeforeSupplierCompleted = !supplierReadCompleted;
        return { isActive: true };
      },
    },
    supplierProduct: {
      create: async (args: { data: Record<string, unknown> }) => args.data,
      update: async (args: { data: Record<string, unknown> }) => args.data,
    },
  };

  return {
    transaction,
    didOverlap: () => productReadStartedBeforeSupplierCompleted,
  };
}

test("supplier offer creation reads locked parents sequentially in one transaction", async () => {
  const mock = createTransaction();
  const service = new SupplierProductsService(
    createPrismaStub(mock.transaction),
  );

  await service.create(1n, {
    productId: "12",
    supplierSku: "SUPPLIER-SKU-12",
    unitPrice: 125.5,
  });

  assert.equal(
    mock.didOverlap(),
    false,
    "product lookup must not start while supplier lookup is still pending",
  );
});

test("supplier offer updates read locked parents sequentially in one transaction", async () => {
  const mock = createTransaction();
  const service = new SupplierProductsService(
    createPrismaStub(mock.transaction),
  );

  await service.update(1n, 12n, { unitPrice: 129.5 });

  assert.equal(
    mock.didOverlap(),
    false,
    "product lookup must not start while supplier lookup is still pending",
  );
});
