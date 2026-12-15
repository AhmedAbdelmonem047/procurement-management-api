import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { PurchaseOrdersService } from "../src/modules/procurement/purchase-orders.service.js";
import { CreatePurchaseOrderDto } from "../src/modules/procurement/dto/create-purchase-order.dto.js";

function prismaStub(value: Record<string, unknown>): PrismaService {
  return value as unknown as PrismaService;
}

function createServiceHarness(options?: {
  requisition?: Record<string, any> | null;
  supplier?: Record<string, any> | null;
  products?: Record<string, any>[];
  offers?: Record<string, any>[];
}) {
  let createArgs: Record<string, any> | undefined;
  const locks: string[] = [];
  const transaction = {
    $queryRaw: async (parts: TemplateStringsArray) => {
      const query = parts.join(" ").replace(/\s+/g, " ").trim();
      locks.push(query);
      return [];
    },
    purchaseRequisition: {
      findUnique: async () =>
        options?.requisition === undefined
          ? {
              id: 22n,
              status: "submitted",
              items: [{ productId: 12n, quantity: 25 }],
            }
          : options.requisition,
    },
    supplier: {
      findUnique: async () =>
        options?.supplier === undefined
          ? { id: 3n, isActive: true }
          : options.supplier,
    },
    product: {
      findMany: async () => options?.products ?? [{ id: 12n }],
    },
    supplierProduct: {
      findMany: async () =>
        options?.offers ?? [
          { productId: 12n, supplierSku: "NILE-PAPER-A4", unitPrice: "125.50" },
        ],
    },
    purchaseOrder: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 77n, ...args.data };
      },
    },
  };

  const service = new PurchaseOrdersService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  return {
    service,
    transaction,
    getCreateArgs: () => createArgs,
    locks,
  };
}

const validDto = {
  supplierId: "3",
  items: [{ productId: "12", quantity: 25 }],
};

test("purchase-order DTO accepts an existing supplier reference and positive item quantities", async () => {
  const dto = plainToInstance(CreatePurchaseOrderDto, validDto);
  assert.deepEqual(await validate(dto), []);
});

test("purchase-order DTO rejects missing, empty, and oversized item arrays", async () => {
  for (const items of [
    undefined,
    [],
    Array.from({ length: 101 }, (_, i) => ({
      productId: String(i + 1),
      quantity: 1,
    })),
  ]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, {
      supplierId: "3",
      items,
    });
    assert.ok((await validate(dto)).length > 0);
  }
});

test("purchase-order DTO rejects invalid supplier/product BIGINT references", async () => {
  for (const supplierId of ["0", "-1", "9223372036854775808"]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, {
      ...validDto,
      supplierId,
    });
    assert.ok((await validate(dto)).length > 0);
  }

  for (const productId of ["0", "-1", "9223372036854775808"]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, {
      supplierId: "3",
      items: [{ productId, quantity: 1 }],
    });
    assert.ok((await validate(dto)).length > 0);
  }
});

test("purchase-order DTO rejects zero, negative, fractional, and oversized quantities", async () => {
  for (const quantity of [0, -1, 1.5, 2_147_483_648]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, {
      supplierId: "3",
      items: [{ productId: "12", quantity }],
    });
    assert.ok((await validate(dto)).length > 0);
  }
});

test("purchase-order DTO rejects duplicate product lines and unknown properties", async () => {
  const duplicate = plainToInstance(CreatePurchaseOrderDto, {
    supplierId: "3",
    items: [
      { productId: "12", quantity: 1 },
      { productId: "12", quantity: 2 },
    ],
  });
  assert.ok((await validate(duplicate)).length > 0);

  const unknown = plainToInstance(CreatePurchaseOrderDto, {
    ...validDto,
    status: "approved",
  });
  assert.ok(
    (await validate(unknown, { whitelist: true, forbidNonWhitelisted: true }))
      .length > 0,
  );
});

test("createDraft validates source references and creates lines using supplier offer prices", async () => {
  const harness = createServiceHarness();

  const result = await harness.service.createDraft(22n, validDto);

  assert.deepEqual(harness.getCreateArgs()?.data, {
    purchaseRequisitionId: 22n,
    supplierId: 3n,
    items: {
      create: [
        {
          productId: 12n,
          quantity: 25,
          unitPrice: "125.50",
        },
      ],
    },
  });
  assert.equal((result as { id: bigint }).id, 77n);
  assert.ok(
    harness.locks.some((query) => query.includes("purchase_requisitions")),
  );
  assert.ok(harness.locks.some((query) => query.includes("suppliers")));
  assert.ok(harness.locks.some((query) => query.includes("products")));
});

test("createDraft rejects missing requisitions", async () => {
  const harness = createServiceHarness({ requisition: null });
  await assert.rejects(
    harness.service.createDraft(22n, validDto),
    NotFoundException,
  );
});

test("createDraft rejects requisitions that are not submitted or approved", async () => {
  const harness = createServiceHarness({
    requisition: {
      id: 22n,
      status: "draft",
      items: [{ productId: 12n, quantity: 25 }],
    },
  });
  await assert.rejects(
    harness.service.createDraft(22n, validDto),
    BadRequestException,
  );
});

test("createDraft rejects missing or inactive suppliers before writing", async () => {
  for (const supplier of [null, { id: 3n, isActive: false }]) {
    const harness = createServiceHarness({ supplier });
    await assert.rejects(
      harness.service.createDraft(22n, validDto),
      NotFoundException,
    );
    assert.equal(harness.getCreateArgs(), undefined);
  }
});

test("createDraft rejects missing or inactive products before writing", async () => {
  const harness = createServiceHarness({ products: [] });
  await assert.rejects(
    harness.service.createDraft(22n, validDto),
    NotFoundException,
  );
  assert.equal(harness.getCreateArgs(), undefined);
});

test("createDraft rejects products that are not part of the source requisition", async () => {
  const harness = createServiceHarness();
  await assert.rejects(
    harness.service.createDraft(22n, {
      supplierId: "3",
      items: [{ productId: "19", quantity: 1 }],
    }),
    BadRequestException,
  );
  assert.equal(harness.getCreateArgs(), undefined);
});

test("createDraft rejects products not offered by the selected supplier", async () => {
  const harness = createServiceHarness({ offers: [] });
  await assert.rejects(
    harness.service.createDraft(22n, validDto),
    BadRequestException,
  );
  assert.equal(harness.getCreateArgs(), undefined);
});

test("service rejects invalid supplier/product IDs and quantities even when DTO validation is bypassed", async () => {
  const harness = createServiceHarness();
  await assert.rejects(
    harness.service.createDraft(22n, {
      supplierId: "9223372036854775808",
      items: [{ productId: "12", quantity: 1 }],
    } as CreatePurchaseOrderDto),
    BadRequestException,
  );
  await assert.rejects(
    harness.service.createDraft(22n, {
      supplierId: "3",
      items: [{ productId: "12", quantity: 0 }],
    } as CreatePurchaseOrderDto),
    BadRequestException,
  );
  await assert.rejects(
    harness.service.createDraft(22n, {
      supplierId: "3",
      items: [
        { productId: "12", quantity: 1 },
        { productId: "12", quantity: 2 },
      ],
    } as CreatePurchaseOrderDto),
    BadRequestException,
  );
});
