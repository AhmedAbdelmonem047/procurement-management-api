import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { CreateRequisitionDto } from "../src/modules/procurement/dto/create-requisition.dto.js";
import { RequisitionsService } from "../src/modules/procurement/requisitions.service.js";

function prismaStub(value: Record<string, unknown>): PrismaService {
  return value as unknown as PrismaService;
}

function dto(items: Array<{ productId: string; quantity: number }>) {
  return { items } as CreateRequisitionDto;
}

async function validationErrors(value: unknown) {
  const instance = plainToInstance(CreateRequisitionDto, value);
  return validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

test("requisition DTO accepts a non-empty list of unique positive product lines", async () => {
  const instance = plainToInstance(CreateRequisitionDto, {
    items: [
      { productId: "12", quantity: 25 },
      { productId: "18", quantity: "4" },
    ],
  });

  assert.equal(instance.items[1].quantity, 4);
  assert.deepEqual(await validate(instance), []);
});

test("requisition DTO rejects missing, empty, or oversized item arrays", async () => {
  const oversizedItems = Array.from({ length: 101 }, (_, index) => ({
    productId: String(index + 1),
    quantity: 1,
  }));

  for (const value of [{}, { items: [] }, { items: oversizedItems }]) {
    assert.ok((await validationErrors(value)).length > 0);
  }
});

test("requisition DTO rejects duplicate products and unknown requester/status fields", async () => {
  const duplicateProducts = await validationErrors({
    items: [
      { productId: "12", quantity: 1 },
      { productId: "12", quantity: 2 },
    ],
  });
  assert.ok(duplicateProducts.length > 0);

  const untrustedHeaderFields = await validationErrors({
    requesterId: "99",
    status: "approved",
    items: [{ productId: "12", quantity: 1 }],
  });
  assert.ok(untrustedHeaderFields.length > 0);

  const untrustedLineFields = await validationErrors({
    items: [{ productId: "12", quantity: 1, unitPrice: 0.01 }],
  });
  assert.ok(untrustedLineFields.length > 0);
});

test("requisition-item DTO rejects invalid BIGINT IDs and non-positive/non-integer quantities", async () => {
  const invalidPayloads = [
    { productId: "0", quantity: 1 },
    { productId: "-1", quantity: 1 },
    { productId: "9223372036854775808", quantity: 1 },
    { productId: "12", quantity: 0 },
    { productId: "12", quantity: -1 },
    { productId: "12", quantity: 1.5 },
    { productId: "12", quantity: 2_147_483_648 },
  ];

  for (const item of invalidPayloads) {
    assert.ok(
      (await validationErrors({ items: [item] })).length > 0,
      `Expected invalid item to fail: ${JSON.stringify(item)}`,
    );
  }
});

test("requisition create verifies active requester/products and writes header plus lines in one Prisma transaction", async () => {
  let transactionCalls = 0;
  const lockedRows: string[] = [];
  let productLookup: Record<string, any> | undefined;
  let createArgs: Record<string, any> | undefined;

  const transaction = {
    $queryRaw: async (query: TemplateStringsArray, id: bigint) => {
      lockedRows.push(`${query.join("?").replace(/\s+/g, " ").trim()}:${id}`);
      return [];
    },
    user: {
      findUnique: async () => ({ id: 7n, isActive: true }),
    },
    product: {
      findMany: async (args: Record<string, any>) => {
        productLookup = args;
        return [
          { id: 12n, isActive: true },
          { id: 18n, isActive: true },
        ];
      },
    },
    purchaseRequisition: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 31n, ...args.data };
      },
    },
  };

  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) => {
        transactionCalls += 1;
        return callback(transaction);
      },
    }),
  );

  const created = await service.create(
    7n,
    dto([
      { productId: "18", quantity: 4 },
      { productId: "12", quantity: 25 },
    ]),
  );

  assert.equal(transactionCalls, 1);
  assert.equal(lockedRows.length, 3);
  assert.match(lockedRows[0], /users/);
  assert.match(lockedRows[1], /products/);
  assert.ok(lockedRows[1].endsWith(":12"));
  assert.ok(lockedRows[2].endsWith(":18"));
  assert.deepEqual(productLookup?.where, {
    id: { in: [18n, 12n] },
  });
  assert.deepEqual(createArgs?.data, {
    requesterId: 7n,
    items: {
      create: [
        { productId: 18n, quantity: 4 },
        { productId: 12n, quantity: 25 },
      ],
    },
  });
  assert.equal(Object.hasOwn(createArgs?.data ?? {}, "status"), false);
  assert.equal((created as { id: bigint }).id, 31n);
});

test("requisition create rejects an inactive requester before creating anything", async () => {
  let createCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ id: 7n, isActive: false }) },
    product: { findMany: async () => [] },
    purchaseRequisition: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.create(7n, dto([{ productId: "12", quantity: 1 }])),
    NotFoundException,
  );
  assert.equal(createCalled, false);
});

test("requisition create rejects missing or archived products before creating anything", async () => {
  let createCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ id: 7n, isActive: true }) },
    product: {
      findMany: async () => [{ id: 12n, isActive: false }],
    },
    purchaseRequisition: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.create(7n, dto([{ productId: "12", quantity: 1 }])),
    NotFoundException,
  );
  assert.equal(createCalled, false);
});

test("service rejects duplicate or invalid lines even when DTO validation is bypassed", async () => {
  let transactionCalls = 0;
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async () => {
        transactionCalls += 1;
        return {};
      },
    }),
  );

  await assert.rejects(
    service.create(
      7n,
      dto([
        { productId: "12", quantity: 1 },
        { productId: "12", quantity: 2 },
      ]),
    ),
    BadRequestException,
  );
  await assert.rejects(
    service.create(7n, dto([{ productId: "12", quantity: 0 }])),
    BadRequestException,
  );
  assert.equal(transactionCalls, 0);
});

test("findOne scopes by requester when an owner ID is supplied", async () => {
  let findArgs: Record<string, any> | undefined;
  const service = new RequisitionsService(
    prismaStub({
      purchaseRequisition: {
        findFirst: async (args: Record<string, any>) => {
          findArgs = args;
          return { id: 31n, requesterId: 7n, items: [] };
        },
      },
    }),
  );

  await service.findOne(31n, 7n);
  assert.deepEqual(findArgs?.where, { id: 31n, requesterId: 7n });
  assert.ok(findArgs?.include.items);
});

test("findOne returns not found when the requisition is absent or outside the owner scope", async () => {
  const service = new RequisitionsService(
    prismaStub({
      purchaseRequisition: { findFirst: async () => null },
    }),
  );

  await assert.rejects(service.findOne(31n, 7n), NotFoundException);
});
