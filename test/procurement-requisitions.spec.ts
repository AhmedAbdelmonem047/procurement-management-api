import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { CreateRequisitionDto } from "../src/modules/procurement/dto/create-requisition.dto.js";
import { CreateRequisitionItemDto } from "../src/modules/procurement/dto/create-requisition-item.dto.js";
import { ListRequisitionsQueryDto } from "../src/modules/procurement/dto/list-requisitions-query.dto.js";
import { UpdateRequisitionItemDto } from "../src/modules/procurement/dto/update-requisition-item.dto.js";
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

test("requisition-item update DTO accepts a positive whole quantity and rejects unsafe values", async () => {
  const valid = plainToInstance(UpdateRequisitionItemDto, { quantity: "8" });
  assert.equal(valid.quantity, 8);
  assert.deepEqual(await validate(valid), []);

  for (const quantity of [0, -1, 1.5, 2_147_483_648, "not-a-number"]) {
    const invalid = plainToInstance(UpdateRequisitionItemDto, { quantity });
    assert.ok(
      (await validate(invalid)).length > 0,
      `Expected invalid quantity to fail: ${String(quantity)}`,
    );
  }

  const unexpectedField = plainToInstance(UpdateRequisitionItemDto, {
    quantity: 4,
    productId: "99",
  });
  assert.ok(
    (
      await validate(unexpectedField, {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).length > 0,
  );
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

function transactionalService(transaction: Record<string, any>) {
  return new RequisitionsService(
    prismaStub({
      $transaction: async (callback: (tx: any) => unknown) =>
        callback(transaction),
    }),
  );
}

test("createDraft creates an empty draft for an active authenticated requester", async () => {
  let createArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ id: 7n, isActive: true }) },
    purchaseRequisition: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 41n, requesterId: 7n, status: "draft", items: [] };
      },
    },
  };

  const created = await transactionalService(transaction).createDraft(7n);

  assert.deepEqual(createArgs?.data, { requesterId: 7n });
  assert.equal((created as { status: string }).status, "draft");
  assert.deepEqual((created as { items: unknown[] }).items, []);
});

test("createDraft rejects inactive requesters without creating a requisition", async () => {
  let createCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ id: 7n, isActive: false }) },
    purchaseRequisition: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };

  await assert.rejects(
    transactionalService(transaction).createDraft(7n),
    NotFoundException,
  );
  assert.equal(createCalled, false);
});

test("addItem locks an owned draft, validates the product and creates a line", async () => {
  let itemCreateArgs: Record<string, any> | undefined;
  let resultLookup: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      findUniqueOrThrow: async (args: Record<string, any>) => {
        resultLookup = args;
        return { id: 31n, status: "draft", items: [{ productId: 12n }] };
      },
    },
    purchaseRequisitionItem: {
      count: async () => 1,
      findFirst: async () => null,
      create: async (args: Record<string, any>) => {
        itemCreateArgs = args;
        return { id: 91n, ...args.data };
      },
    },
    product: {
      findMany: async () => [{ id: 12n, isActive: true }],
    },
  };

  const result = await transactionalService(transaction).addItem(31n, 7n, {
    productId: "12",
    quantity: 5,
  } as CreateRequisitionItemDto);

  assert.deepEqual(itemCreateArgs?.data, {
    purchaseRequisitionId: 31n,
    productId: 12n,
    quantity: 5,
  });
  assert.equal(resultLookup?.where.id, 31n);
  assert.ok(resultLookup?.include.items);
  assert.equal((result as { items: unknown[] }).items.length, 1);
});

test("addItem rejects additions to non-draft requisitions", async () => {
  let countCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "submitted" }),
    },
    purchaseRequisitionItem: {
      count: async () => {
        countCalled = true;
        return 0;
      },
    },
  };

  await assert.rejects(
    transactionalService(transaction).addItem(31n, 7n, {
      productId: "12",
      quantity: 1,
    } as CreateRequisitionItemDto),
    ConflictException,
  );
  assert.equal(countCalled, false);
});

test("addItem rejects an inactive product and a duplicate product line", async () => {
  let createCalled = false;
  const inactiveProductTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      count: async () => 0,
      findFirst: async () => null,
      create: async () => {
        createCalled = true;
        return {};
      },
    },
    product: { findMany: async () => [{ id: 12n, isActive: false }] },
  };

  await assert.rejects(
    transactionalService(inactiveProductTransaction).addItem(31n, 7n, {
      productId: "12",
      quantity: 1,
    } as CreateRequisitionItemDto),
    NotFoundException,
  );
  assert.equal(createCalled, false);

  const duplicateTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      count: async () => 1,
      findFirst: async () => ({ id: 91n }),
      create: async () => {
        createCalled = true;
        return {};
      },
    },
    product: { findMany: async () => [{ id: 12n, isActive: true }] },
  };

  await assert.rejects(
    transactionalService(duplicateTransaction).addItem(31n, 7n, {
      productId: "12",
      quantity: 1,
    } as CreateRequisitionItemDto),
    ConflictException,
  );
  assert.equal(createCalled, false);
});

test("addItem rejects invalid item data even when DTO validation is bypassed", async () => {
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
    service.addItem(31n, 7n, {
      productId: "0",
      quantity: 1,
    } as CreateRequisitionItemDto),
    BadRequestException,
  );
  await assert.rejects(
    service.addItem(31n, 7n, {
      productId: "12",
      quantity: 0,
    } as CreateRequisitionItemDto),
    BadRequestException,
  );
  assert.equal(transactionCalls, 0);
});

test("addItem enforces the 100-line maximum", async () => {
  let productLookupCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      count: async () => 100,
    },
    product: {
      findMany: async () => {
        productLookupCalled = true;
        return [{ id: 12n, isActive: true }];
      },
    },
  };

  await assert.rejects(
    transactionalService(transaction).addItem(31n, 7n, {
      productId: "12",
      quantity: 1,
    } as CreateRequisitionItemDto),
    BadRequestException,
  );
  assert.equal(productLookupCalled, false);
});

test("removeItem deletes only a line belonging to an owned draft", async () => {
  let deleteArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      findUniqueOrThrow: async () => ({ id: 31n, status: "draft", items: [] }),
    },
    purchaseRequisitionItem: {
      findFirst: async (args: Record<string, any>) => {
        assert.deepEqual(args.where, {
          id: 91n,
          purchaseRequisitionId: 31n,
        });
        return { id: 91n };
      },
      delete: async (args: Record<string, any>) => {
        deleteArgs = args;
        return { id: 91n };
      },
    },
  };

  const result = await transactionalService(transaction).removeItem(
    31n,
    91n,
    7n,
  );

  assert.deepEqual(deleteArgs?.where, { id: 91n });
  assert.equal((result as { status: string }).status, "draft");
});

test("updateItem changes only the quantity of a line on an owned draft", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      findUniqueOrThrow: async () => ({
        id: 31n,
        status: "draft",
        items: [{ id: 91n, quantity: 8 }],
      }),
    },
    purchaseRequisitionItem: {
      findFirst: async (args: Record<string, any>) => {
        assert.deepEqual(args.where, {
          id: 91n,
          purchaseRequisitionId: 31n,
        });
        return { id: 91n, productId: 18n };
      },
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 91n, quantity: 8 };
      },
    },
    product: {
      findMany: async () => [{ id: 18n, isActive: true }],
    },
  };

  const result = await transactionalService(transaction).updateItem(
    31n,
    91n,
    7n,
    { quantity: 8 } as UpdateRequisitionItemDto,
  );

  assert.deepEqual(updateArgs, {
    where: { id: 91n },
    data: { quantity: 8 },
  });
  assert.equal((result as { status: string }).status, "draft");
  assert.equal(
    (result as { items: Array<{ quantity: number }> }).items[0]?.quantity,
    8,
  );
});

test("updateItem rejects missing lines, non-draft requisitions, and invalid quantities", async () => {
  let updateCalled = false;
  const missingLineTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      findFirst: async () => null,
      update: async () => {
        updateCalled = true;
      },
    },
  };
  await assert.rejects(
    transactionalService(missingLineTransaction).updateItem(31n, 91n, 7n, {
      quantity: 8,
    } as UpdateRequisitionItemDto),
    NotFoundException,
  );

  const submittedTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "submitted" }),
    },
    purchaseRequisitionItem: {
      findFirst: async () => ({ id: 91n }),
      update: async () => {
        updateCalled = true;
      },
    },
  };
  await assert.rejects(
    transactionalService(submittedTransaction).updateItem(31n, 91n, 7n, {
      quantity: 8,
    } as UpdateRequisitionItemDto),
    ConflictException,
  );

  await assert.rejects(
    transactionalService(missingLineTransaction).updateItem(31n, 91n, 7n, {
      quantity: 0,
    } as UpdateRequisitionItemDto),
    BadRequestException,
  );

  const inactiveProductTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      findFirst: async () => ({ id: 91n, productId: 18n }),
      update: async () => {
        updateCalled = true;
      },
    },
    product: {
      findMany: async () => [{ id: 18n, isActive: false }],
    },
  };
  await assert.rejects(
    transactionalService(inactiveProductTransaction).updateItem(31n, 91n, 7n, {
      quantity: 8,
    } as UpdateRequisitionItemDto),
    NotFoundException,
  );
  assert.equal(updateCalled, false);
});

test("removeItem rejects missing lines and non-draft requisitions", async () => {
  const missingLineTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
    },
    purchaseRequisitionItem: {
      findFirst: async () => null,
      delete: async () => {
        throw new Error("delete must not be called");
      },
    },
  };
  await assert.rejects(
    transactionalService(missingLineTransaction).removeItem(31n, 91n, 7n),
    NotFoundException,
  );

  let itemLookupCalled = false;
  const submittedTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "submitted" }),
    },
    purchaseRequisitionItem: {
      findFirst: async () => {
        itemLookupCalled = true;
        return null;
      },
    },
  };
  await assert.rejects(
    transactionalService(submittedTransaction).removeItem(31n, 91n, 7n),
    ConflictException,
  );
  assert.equal(itemLookupCalled, false);
});

test("submit requires an owned non-empty draft and transitions it to submitted", async () => {
  let updateArgs: Record<string, any> | undefined;
  const lockedProductIds: bigint[] = [];
  const transaction = {
    $queryRaw: async (query: TemplateStringsArray, id: bigint) => {
      const sql = query.join("?").replace(/\s+/g, " ").trim();
      if (sql.includes("FROM products")) lockedProductIds.push(id);
      return [];
    },
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      updateMany: async (args: Record<string, any>) => {
        updateArgs = args;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({
        id: 31n,
        status: "submitted",
        items: [],
      }),
    },
    purchaseRequisitionItem: {
      findMany: async () => [{ productId: 18n }, { productId: 12n }],
    },
    product: {
      findMany: async () => [
        { id: 12n, isActive: true },
        { id: 18n, isActive: true },
      ],
    },
    auditLog: { create: async () => ({ id: 1n }) },
  };

  const result = await transactionalService(transaction).submit(31n, 7n);

  assert.deepEqual(lockedProductIds, [12n, 18n]);
  assert.deepEqual(updateArgs?.where, {
    id: 31n,
    requesterId: 7n,
    status: "draft",
  });
  assert.deepEqual(updateArgs?.data, { status: "submitted" });
  assert.equal((result as { status: string }).status, "submitted");
});

test("submit rejects empty drafts and drafts whose products are no longer active", async () => {
  let updateCalled = false;
  const emptyTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      updateMany: async () => {
        updateCalled = true;
        return { count: 1 };
      },
    },
    purchaseRequisitionItem: { findMany: async () => [] },
  };
  await assert.rejects(
    transactionalService(emptyTransaction).submit(31n, 7n),
    BadRequestException,
  );
  assert.equal(updateCalled, false);

  const inactiveProductTransaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "draft" }),
      updateMany: async () => {
        updateCalled = true;
        return { count: 1 };
      },
    },
    purchaseRequisitionItem: {
      findMany: async () => [{ productId: 12n }],
    },
    product: { findMany: async () => [{ id: 12n, isActive: false }] },
  };
  await assert.rejects(
    transactionalService(inactiveProductTransaction).submit(31n, 7n),
    NotFoundException,
  );
  assert.equal(updateCalled, false);
});

test("submit rejects requisitions that are already submitted or otherwise not drafts", async () => {
  let itemLookupCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: {
      findFirst: async () => ({ id: 31n, status: "submitted" }),
    },
    purchaseRequisitionItem: {
      findMany: async () => {
        itemLookupCalled = true;
        return [{ productId: 12n }];
      },
    },
  };

  await assert.rejects(
    transactionalService(transaction).submit(31n, 7n),
    ConflictException,
  );
  assert.equal(itemLookupCalled, false);
});

test("cancel changes an owned draft or submitted requisition to cancelled", async () => {
  for (const status of ["draft", "submitted"]) {
    let updateArgs: Record<string, any> | undefined;
    const transaction = {
      $queryRaw: async () => [],
      purchaseRequisition: {
        findFirst: async () => ({ id: 31n, status }),
        updateMany: async (args: Record<string, any>) => {
          updateArgs = args;
          return { count: 1 };
        },
        findUniqueOrThrow: async () => ({ id: 31n, status: "cancelled" }),
      },
      auditLog: { create: async () => ({ id: 1n }) },
    };

    const result = await transactionalService(transaction).cancel(31n, 7n);

    assert.deepEqual(updateArgs?.where, {
      id: 31n,
      requesterId: 7n,
      status,
    });
    assert.deepEqual(updateArgs?.data, { status: "cancelled" });
    assert.equal((result as { status: string }).status, "cancelled");
  }
});

test("cancel rejects approved, rejected, and already-cancelled requisitions", async () => {
  for (const status of ["approved", "rejected", "cancelled"]) {
    let updateCalled = false;
    const transaction = {
      $queryRaw: async () => [],
      purchaseRequisition: {
        findFirst: async () => ({ id: 31n, status }),
        updateMany: async () => {
          updateCalled = true;
          return { count: 1 };
        },
      },
    };

    await assert.rejects(
      transactionalService(transaction).cancel(31n, 7n),
      ConflictException,
    );
    assert.equal(updateCalled, false);
  }
});

test("draft operations return not found for requisitions outside the requester's ownership", async () => {
  let itemCountCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    purchaseRequisition: { findFirst: async () => null },
    purchaseRequisitionItem: {
      count: async () => {
        itemCountCalled = true;
        return 0;
      },
    },
  };

  await assert.rejects(
    transactionalService(transaction).addItem(31n, 99n, {
      productId: "12",
      quantity: 1,
    } as CreateRequisitionItemDto),
    NotFoundException,
  );
  assert.equal(itemCountCalled, false);
});

function requisitionDecisionHarness(options?: {
  requisition?: { id: bigint; requesterId: bigint; status: string } | null;
  approver?: { id: bigint; isActive: boolean } | null;
  updateCount?: number;
  auditError?: Error;
}) {
  const calls: string[] = [];
  let updateArgs: Record<string, any> | undefined;
  let auditArgs: Record<string, any> | undefined;
  let finalReadArgs: Record<string, any> | undefined;
  let transactionCommitted = false;

  const transaction = {
    $queryRaw: async (parts: TemplateStringsArray) => {
      calls.push(`lock:${parts.join(" ").replace(/\s+/g, " ").trim()}`);
      return [];
    },
    purchaseRequisition: {
      findUnique: async () =>
        options && Object.hasOwn(options, "requisition")
          ? options.requisition
          : { id: 31n, requesterId: 7n, status: "submitted" },
      updateMany: async (args: Record<string, any>) => {
        calls.push("update");
        updateArgs = args;
        return { count: options?.updateCount ?? 1 };
      },
    },
    user: {
      findUnique: async () =>
        options && Object.hasOwn(options, "approver")
          ? options.approver
          : { id: 50n, isActive: true },
    },
    auditLog: {
      create: async (args: Record<string, any>) => {
        calls.push("audit");
        auditArgs = args;
        if (options?.auditError) throw options.auditError;
        return { id: 1n };
      },
    },
  };

  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) => {
        const result = await callback(transaction);
        transactionCommitted = true;
        return result;
      },
      purchaseRequisition: {
        findFirst: async (args: Record<string, any>) => {
          calls.push("post-commit-read");
          assert.equal(transactionCommitted, true);
          finalReadArgs = args;
          return {
            id: 31n,
            requesterId: 7n,
            status: updateArgs?.data?.status ?? "submitted",
            items: [],
          };
        },
      },
    }),
  );

  return {
    service,
    calls,
    get updateArgs() {
      return updateArgs;
    },
    get auditArgs() {
      return auditArgs;
    },
    get finalReadArgs() {
      return finalReadArgs;
    },
    get transactionCommitted() {
      return transactionCommitted;
    },
  };
}

test("approve locks a submitted requisition, checks the active approver, and audits atomically", async () => {
  const harness = requisitionDecisionHarness();

  const approved = await harness.service.approve(31n, 50n);

  assert.deepEqual(harness.updateArgs?.where, {
    id: 31n,
    status: "submitted",
  });
  assert.deepEqual(harness.updateArgs?.data, { status: "approved" });
  assert.deepEqual(harness.auditArgs?.data, {
    actorId: 50n,
    action: "purchase_requisition.approved",
    entityType: "purchase_requisition",
    entityId: "31",
    oldValues: { status: "submitted" },
    newValues: { status: "approved" },
    metadata: { requesterId: "7" },
  });
  assert.ok(harness.calls[0]?.startsWith("lock:"));
  assert.deepEqual(harness.calls.slice(-3), [
    "update",
    "audit",
    "post-commit-read",
  ]);
  assert.equal(harness.transactionCommitted, true);
  assert.deepEqual(harness.finalReadArgs?.where, { id: 31n });
  assert.equal((approved as { status: string }).status, "approved");
});

test("reject locks a submitted requisition and records the authenticated rejecting actor", async () => {
  const harness = requisitionDecisionHarness();

  const rejected = await harness.service.reject(31n, 50n);

  assert.deepEqual(harness.updateArgs?.data, { status: "rejected" });
  assert.equal(harness.auditArgs?.data.action, "purchase_requisition.rejected");
  assert.deepEqual(harness.auditArgs?.data.newValues, { status: "rejected" });
  assert.equal((rejected as { status: string }).status, "rejected");
});

test("requisition decisions reject missing, inactive, and self-approving actors", async () => {
  const missingRequisition = requisitionDecisionHarness({ requisition: null });
  await assert.rejects(
    missingRequisition.service.approve(31n, 50n),
    NotFoundException,
  );
  assert.equal(missingRequisition.updateArgs, undefined);

  const inactiveApprover = requisitionDecisionHarness({
    approver: { id: 50n, isActive: false },
  });
  await assert.rejects(
    inactiveApprover.service.reject(31n, 50n),
    NotFoundException,
  );
  assert.equal(inactiveApprover.updateArgs, undefined);

  for (const decision of ["approve", "reject"] as const) {
    const selfDecision = requisitionDecisionHarness({
      requisition: { id: 31n, requesterId: 50n, status: "submitted" },
    });
    await assert.rejects(
      selfDecision.service[decision](31n, 50n),
      ForbiddenException,
    );
    assert.equal(selfDecision.updateArgs, undefined);
    assert.equal(selfDecision.auditArgs, undefined);
  }
});

test("only submitted requisitions can be approved or rejected", async () => {
  for (const status of ["draft", "approved", "rejected", "cancelled"]) {
    for (const decision of ["approve", "reject"] as const) {
      const harness = requisitionDecisionHarness({
        requisition: { id: 31n, requesterId: 7n, status },
      });
      await assert.rejects(
        harness.service[decision](31n, 50n),
        ConflictException,
      );
      assert.equal(harness.updateArgs, undefined);
      assert.equal(harness.auditArgs, undefined);
    }
  }
});

test("a stale conditional requisition decision fails without an audit event", async () => {
  const harness = requisitionDecisionHarness({ updateCount: 0 });

  await assert.rejects(harness.service.approve(31n, 50n), ConflictException);
  assert.equal(harness.auditArgs, undefined);
  assert.equal(harness.transactionCommitted, false);
});

test("an audit failure aborts the requisition decision transaction", async () => {
  const harness = requisitionDecisionHarness({
    auditError: new Error("audit storage unavailable"),
  });

  await assert.rejects(
    harness.service.approve(31n, 50n),
    /audit storage unavailable/,
  );
  assert.equal(harness.updateArgs?.data.status, "approved");
  assert.equal(harness.transactionCommitted, false);
  assert.equal(harness.finalReadArgs, undefined);
});

test("findAll applies owner/status filters, stable sorting, and pagination in one Prisma transaction", async () => {
  let findManyArgs: Record<string, any> | undefined;
  let countArgs: Record<string, any> | undefined;
  let transactionCalls = 0;
  const rows = [{ id: 31n, requesterId: 7n, status: "draft" }];
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (operations: Promise<unknown>[]) => {
        transactionCalls += 1;
        return Promise.all(operations);
      },
      purchaseRequisition: {
        findMany: async (args: Record<string, any>) => {
          findManyArgs = args;
          return rows;
        },
        count: async (args: Record<string, any>) => {
          countArgs = args;
          return 3;
        },
      },
    }),
  );

  const result = await service.findAll(
    {
      page: 2,
      pageSize: 1,
      status: "draft",
    } as ListRequisitionsQueryDto,
    7n,
  );

  assert.equal(transactionCalls, 1);
  assert.deepEqual(findManyArgs?.where, { requesterId: 7n, status: "draft" });
  assert.deepEqual(countArgs?.where, { requesterId: 7n, status: "draft" });
  assert.deepEqual(findManyArgs?.orderBy, [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
  assert.equal(findManyArgs?.skip, 1);
  assert.equal(findManyArgs?.take, 1);
  assert.deepEqual(result, {
    data: rows,
    meta: {
      page: 2,
      pageSize: 1,
      totalItems: 3,
      totalPages: 3,
      sortBy: "createdAt",
      sortOrder: "desc",
    },
  });
});

test("findAll omits requester scoping for principals with read-all permission", async () => {
  let where: Record<string, any> | undefined;
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (operations: Promise<unknown>[]) =>
        Promise.all(operations),
      purchaseRequisition: {
        findMany: async (args: Record<string, any>) => {
          where = args.where;
          return [];
        },
        count: async () => 0,
      },
    }),
  );

  await service.findAll({ status: "submitted" } as ListRequisitionsQueryDto);
  assert.deepEqual(where, { status: "submitted" });
});

test("findAll avoids applying a duplicate ID order when ID is the requested sort", async () => {
  let orderBy: unknown;
  const service = new RequisitionsService(
    prismaStub({
      $transaction: async (operations: Promise<unknown>[]) =>
        Promise.all(operations),
      purchaseRequisition: {
        findMany: async (args: Record<string, unknown>) => {
          orderBy = args.orderBy;
          return [];
        },
        count: async () => 0,
      },
    }),
  );

  await service.findAll({
    sortBy: "id",
    sortOrder: "asc",
  } as ListRequisitionsQueryDto);
  assert.deepEqual(orderBy, [{ id: "asc" }]);
});
