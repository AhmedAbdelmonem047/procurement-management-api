import "reflect-metadata";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  previouslyOrderedItems?: Record<string, any>[];
  order?: Record<string, any> | null;
  actor?: Record<string, any> | null;
  transitionCount?: number;
}) {
  let createArgs: Record<string, any> | undefined;
  let updateArgs: Record<string, any> | undefined;
  let approvalArgs: Record<string, any> | undefined;
  let auditArgs: Record<string, any> | undefined;
  let previouslyOrderedArgs: Record<string, any> | undefined;
  let responseLookupArgs: Record<string, any> | undefined;
  let transactionCommitted = false;
  let responseWasLoadedAfterCommit = false;
  const locks: string[] = [];
  let currentOrder: Record<string, any> | null =
    options && Object.hasOwn(options, "order")
      ? (options.order ?? null)
      : {
          id: 77n,
          status: "pending_approval",
          createdById: 60n,
          items: [
            { id: 1n, productId: 12n, quantity: 25, unitPrice: "125.50" },
          ],
          approvals: [],
        };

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
              status: "approved",
              items: [
                { productId: 12n, quantity: 25 },
                { productId: 13n, quantity: 4 },
              ],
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
      findMany: async (args: Record<string, any>) => {
        // Mimic Prisma's `where.id.in` filter. Returning both fixture products
        // for a one-product request makes the service correctly interpret the
        // mock result as containing an unexpected/missing product.
        if (options?.products !== undefined) return options.products;
        const requestedIds = args.where?.id?.in as bigint[] | undefined;
        return [{ id: 12n }, { id: 13n }].filter(
          (product) => !requestedIds || requestedIds.includes(product.id),
        );
      },
    },
    supplierProduct: {
      findMany: async () =>
        options?.offers ?? [
          { productId: 12n, supplierSku: "NILE-PAPER-A4", unitPrice: "125.50" },
          { productId: 13n, supplierSku: "NILE-INK-BLACK", unitPrice: "5.20" },
        ],
    },
    purchaseOrderItem: {
      findMany: async (args: Record<string, any>) => {
        previouslyOrderedArgs = args;
        return options?.previouslyOrderedItems ?? [];
      },
    },
    purchaseOrder: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        const createdItems = args.data.items.create.map(
          (item: Record<string, any>, index: number) => ({
            id: BigInt(index + 1),
            ...item,
          }),
        );
        currentOrder = {
          id: 77n,
          status: "draft",
          purchaseRequisitionId: args.data.purchaseRequisition.connect.id,
          supplierId: args.data.supplier.connect.id,
          items: createdItems,
          approvals: [],
        };
        return currentOrder;
      },
      findUnique: async () => currentOrder,
      updateMany: async (args: Record<string, any>) => {
        updateArgs = args;
        if (options?.transitionCount === 0) return { count: 0 };
        if (currentOrder) {
          currentOrder = { ...currentOrder, status: args.data.status };
        }
        return { count: 1 };
      },
      findUniqueOrThrow: async () => currentOrder,
    },
    user: {
      findUnique: async ({ where }: { where: { id: bigint } }) =>
        options?.actor === undefined
          ? { id: where.id, isActive: true }
          : options.actor,
    },
    approval: {
      create: async (args: Record<string, any>) => {
        approvalArgs = args;
        const saved = {
          id: 101n,
          ...args.data,
          decidedAt: new Date("2026-12-16T12:00:00.000Z"),
          approver: {
            id: args.data.approverId,
            email: "approver@example.test",
          },
        };
        if (currentOrder) {
          currentOrder = {
            ...currentOrder,
            approvals: [...(currentOrder.approvals ?? []), saved],
          };
        }
        return saved;
      },
    },
    auditLog: {
      create: async (args: Record<string, any>) => {
        auditArgs = args;
        return { id: 201n, ...args.data };
      },
    },
  };

  const service = new PurchaseOrdersService(
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) => {
        const result = await callback(transaction);
        transactionCommitted = true;
        return result;
      },
      purchaseOrder: {
        findUniqueOrThrow: async (args: Record<string, any>) => {
          responseLookupArgs = args;
          responseWasLoadedAfterCommit = transactionCommitted;
          return currentOrder;
        },
      },
    }),
  );

  return {
    service,
    transaction,
    getCreateArgs: () => createArgs,
    getUpdateArgs: () => updateArgs,
    getApprovalArgs: () => approvalArgs,
    getAuditArgs: () => auditArgs,
    getPreviouslyOrderedArgs: () => previouslyOrderedArgs,
    getCurrentOrder: () => currentOrder,
    getResponseLookupArgs: () => responseLookupArgs,
    responseWasLoadedAfterCommit: () => responseWasLoadedAfterCommit,
    locks,
  };
}

const validDto = {
  supplierId: "3",
  items: [{ productId: "12", quantity: 25 }],
};

test("purchase-order DTO accepts supplier/product references and positive quantities", async () => {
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

test("purchase-order DTO rejects invalid BIGINT references and quantities", async () => {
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

  for (const quantity of [0, -1, 1.5, 2_147_483_648]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, {
      supplierId: "3",
      items: [{ productId: "12", quantity }],
    });
    assert.ok((await validate(dto)).length > 0);
  }
});

test("purchase-order DTO rejects duplicate lines and client-controlled prices, totals, or status", async () => {
  const duplicate = plainToInstance(CreatePurchaseOrderDto, {
    supplierId: "3",
    items: [
      { productId: "12", quantity: 1 },
      { productId: "12", quantity: 2 },
    ],
  });
  assert.ok((await validate(duplicate)).length > 0);

  for (const payload of [
    { ...validDto, status: "approved" },
    { ...validDto, unitPrice: "0.01" },
    { ...validDto, lineTotal: "0.01" },
    { ...validDto, totalAmount: "0.01" },
    {
      supplierId: "3",
      items: [{ productId: "12", quantity: 1, unitPrice: "0.01" }],
    },
    {
      supplierId: "3",
      items: [{ productId: "12", quantity: 1, lineTotal: "0.01" }],
    },
    {
      supplierId: "3",
      items: [
        {
          productId: "12",
          quantity: 1,
          supplierId: "999",
          purchaseRequisitionId: "999",
        },
      ],
    },
  ]) {
    const dto = plainToInstance(CreatePurchaseOrderDto, payload);
    assert.ok(
      (
        await validate(dto, {
          whitelist: true,
          forbidNonWhitelisted: true,
        })
      ).length > 0,
    );
  }
});

test("creation requires an approved requisition and copies its references and selected quantities", async () => {
  const harness = createServiceHarness();
  const dto = {
    supplierId: "3",
    items: [
      { productId: "12", quantity: 20 },
      { productId: "13", quantity: 3 },
    ],
  };

  const result = (await harness.service.createFromApprovedRequisition(
    22n,
    dto,
    50n,
  )) as Record<string, any>;

  assert.deepEqual(harness.getCreateArgs()?.data, {
    purchaseRequisition: { connect: { id: 22n } },
    supplier: { connect: { id: 3n } },
    createdBy: { connect: { id: 50n } },
    items: {
      create: [
        {
          quantity: 20,
          requisitionItem: {
            connect: {
              purchaseRequisitionId_productId: {
                purchaseRequisitionId: 22n,
                productId: 12n,
              },
            },
          },
          supplierProduct: {
            connect: {
              supplierId_productId: { supplierId: 3n, productId: 12n },
            },
          },
          product: { connect: { id: 12n } },
          unitPrice: "125.50",
        },
        {
          quantity: 3,
          requisitionItem: {
            connect: {
              purchaseRequisitionId_productId: {
                purchaseRequisitionId: 22n,
                productId: 13n,
              },
            },
          },
          supplierProduct: {
            connect: {
              supplierId_productId: { supplierId: 3n, productId: 13n },
            },
          },
          product: { connect: { id: 13n } },
          unitPrice: "5.20",
        },
      ],
    },
  });
  assert.equal(result.status, "draft");
  assert.deepEqual(harness.getCreateArgs()?.select, { id: true });
  assert.equal("include" in (harness.getCreateArgs() ?? {}), false);
  assert.equal(harness.responseWasLoadedAfterCommit(), true);
  assert.deepEqual(harness.getResponseLookupArgs()?.where, { id: 77n });
  assert.ok(harness.getResponseLookupArgs()?.include);
  assert.deepEqual(harness.getAuditArgs()?.data, {
    actorId: 50n,
    action: "purchase_order.created",
    entityType: "purchase_order",
    entityId: "77",
    newValues: {
      status: "draft",
      purchaseRequisitionId: "22",
      supplierId: "3",
      createdById: "50",
    },
  });
  assert.equal("createdAt" in (harness.getAuditArgs()?.data ?? {}), false);
  assert.equal(result.items[0].lineTotal, "2510.00");
  assert.equal(result.items[1].lineTotal, "15.60");
  assert.equal(result.totalAmount, "2525.60");
  assert.ok(
    harness.locks.some((query) => query.includes("purchase_requisitions")),
  );
  assert.ok(harness.locks.some((query) => query.includes("suppliers")));
  assert.ok(harness.locks.some((query) => query.includes("products")));
  assert.ok(harness.locks.some((query) => query.includes("supplier_products")));
  assert.deepEqual(
    harness.getPreviouslyOrderedArgs()?.where.purchaseOrder.is.status.notIn,
    ["rejected", "cancelled"],
  );
});

test("creation rejects missing requisitions and every source status other than approved", async () => {
  const missing = createServiceHarness({ requisition: null });
  await assert.rejects(
    missing.service.createFromApprovedRequisition(22n, validDto, 50n),
    NotFoundException,
  );

  for (const status of ["draft", "submitted", "rejected", "cancelled"]) {
    const harness = createServiceHarness({
      requisition: {
        id: 22n,
        status,
        items: [{ productId: 12n, quantity: 25 }],
      },
    });
    await assert.rejects(
      harness.service.createFromApprovedRequisition(22n, validDto, 50n),
      BadRequestException,
    );
    assert.equal(harness.getCreateArgs(), undefined);
  }
});

test("creation rejects an empty approved requisition", async () => {
  const harness = createServiceHarness({
    requisition: { id: 22n, status: "approved", items: [] },
  });
  await assert.rejects(
    harness.service.createFromApprovedRequisition(22n, validDto, 50n),
    BadRequestException,
  );
});

test("creation rejects missing/inactive suppliers and products before writing", async () => {
  for (const supplier of [null, { id: 3n, isActive: false }]) {
    const harness = createServiceHarness({ supplier });
    await assert.rejects(
      harness.service.createFromApprovedRequisition(22n, validDto, 50n),
      NotFoundException,
    );
    assert.equal(harness.getCreateArgs(), undefined);
  }

  const missingProduct = createServiceHarness({ products: [] });
  await assert.rejects(
    missingProduct.service.createFromApprovedRequisition(22n, validDto, 50n),
    NotFoundException,
  );
  assert.equal(missingProduct.getCreateArgs(), undefined);
});

test("creation rejects products outside the requisition or without a supplier offer", async () => {
  const notRequested = createServiceHarness();
  await assert.rejects(
    notRequested.service.createFromApprovedRequisition(
      22n,
      {
        supplierId: "3",
        items: [{ productId: "99", quantity: 1 }],
      },
      50n,
    ),
    BadRequestException,
  );

  const noOffer = createServiceHarness({ offers: [] });
  await assert.rejects(
    noOffer.service.createFromApprovedRequisition(22n, validDto, 50n),
    BadRequestException,
  );
  assert.equal(noOffer.getCreateArgs(), undefined);
});

test("creation prevents total ordered quantities from exceeding the requisition", async () => {
  const harness = createServiceHarness({
    previouslyOrderedItems: [{ productId: 12n, quantity: 10 }],
  });
  await assert.rejects(
    harness.service.createFromApprovedRequisition(22n, validDto, 50n),
    ConflictException,
  );
  assert.equal(harness.getCreateArgs(), undefined);
});

test("creation accepts the exact remaining requisition quantity", async () => {
  const harness = createServiceHarness({
    previouslyOrderedItems: [{ productId: 12n, quantity: 10 }],
  });
  await harness.service.createFromApprovedRequisition(
    22n,
    {
      supplierId: "3",
      items: [{ productId: "12", quantity: 15 }],
    },
    50n,
  );
  assert.ok(harness.getCreateArgs());
});

test("creation ignores client price fields and validates service input if DTO validation is bypassed", async () => {
  const harness = createServiceHarness();
  await harness.service.createFromApprovedRequisition(
    22n,
    {
      supplierId: "3",
      items: [
        {
          productId: "12",
          quantity: 1,
          unitPrice: "0.01",
          supplierId: "999",
          purchaseRequisitionId: "999",
          lineTotal: "0.01",
        },
      ],
      totalAmount: "0.01",
    } as unknown as CreatePurchaseOrderDto,
    50n,
  );
  assert.deepEqual(harness.getCreateArgs()?.data.items.create, [
    {
      quantity: 1,
      requisitionItem: {
        connect: {
          purchaseRequisitionId_productId: {
            purchaseRequisitionId: 22n,
            productId: 12n,
          },
        },
      },
      supplierProduct: {
        connect: {
          supplierId_productId: { supplierId: 3n, productId: 12n },
        },
      },
      product: { connect: { id: 12n } },
      unitPrice: "125.50",
    },
  ]);

  await assert.rejects(
    harness.service.createFromApprovedRequisition(
      22n,
      {
        supplierId: "9223372036854775808",
        items: [{ productId: "12", quantity: 1 }],
      } as CreatePurchaseOrderDto,
      50n,
    ),
    BadRequestException,
  );
  await assert.rejects(
    harness.service.createFromApprovedRequisition(
      22n,
      {
        supplierId: "3",
        items: [{ productId: "12", quantity: 0 }],
      } as CreatePurchaseOrderDto,
      50n,
    ),
    BadRequestException,
  );
});

test("submitForApproval transitions only a draft and records its actor", async () => {
  const harness = createServiceHarness({
    order: {
      id: 77n,
      status: "draft",
      items: [{ quantity: 2, unitPrice: "10.25" }],
      approvals: [],
    },
  });
  const result = (await harness.service.submitForApproval(77n, 50n)) as any;

  assert.deepEqual(harness.getUpdateArgs()?.where, {
    id: 77n,
    status: "draft",
  });
  assert.deepEqual(harness.getUpdateArgs()?.data, {
    status: "pending_approval",
  });
  assert.deepEqual(harness.getAuditArgs()?.data, {
    actorId: 50n,
    action: "purchase_order.submitted_for_approval",
    entityType: "purchase_order",
    entityId: "77",
    oldValues: { status: "draft" },
    newValues: { status: "pending_approval" },
  });
  assert.equal("createdAt" in (harness.getAuditArgs()?.data ?? {}), false);
  assert.equal(result.status, "pending_approval");
  assert.equal(result.totalAmount, "20.50");
});

test("submitForApproval rejects a non-draft order", async () => {
  const harness = createServiceHarness({
    order: { id: 77n, status: "pending_approval", items: [], approvals: [] },
  });
  await assert.rejects(
    harness.service.submitForApproval(77n, 50n),
    ConflictException,
  );
  assert.equal(harness.getUpdateArgs(), undefined);
  assert.equal(harness.getAuditArgs(), undefined);
});

test("approve updates the order and records approver identity and database timestamp in one transaction", async () => {
  const harness = createServiceHarness();
  const result = (await harness.service.approve(77n, 50n)) as any;

  assert.deepEqual(harness.getUpdateArgs()?.data, { status: "approved" });
  assert.deepEqual(harness.getApprovalArgs()?.data, {
    purchaseOrderId: 77n,
    approverId: 50n,
    status: "approved",
  });
  assert.equal("decidedAt" in (harness.getApprovalArgs()?.data ?? {}), false);
  assert.equal(result.status, "approved");
  assert.equal(result.approvals[0].approverId, 50n);
  assert.equal(result.approvals[0].status, "approved");
  assert.deepEqual(harness.getAuditArgs()?.data, {
    actorId: 50n,
    action: "purchase_order.approved",
    entityType: "purchase_order",
    entityId: "77",
    oldValues: { status: "pending_approval" },
    newValues: { status: "approved" },
  });
  assert.equal("createdAt" in (harness.getAuditArgs()?.data ?? {}), false);
});

test("reject records the authenticated approver as an immutable decision event", async () => {
  const harness = createServiceHarness();
  const result = (await harness.service.reject(77n, 51n)) as any;

  assert.deepEqual(harness.getUpdateArgs()?.data, { status: "rejected" });
  assert.equal(harness.getApprovalArgs()?.data.approverId, 51n);
  assert.equal(harness.getApprovalArgs()?.data.status, "rejected");
  assert.deepEqual(harness.getAuditArgs()?.data, {
    actorId: 51n,
    action: "purchase_order.rejected",
    entityType: "purchase_order",
    entityId: "77",
    oldValues: { status: "pending_approval" },
    newValues: { status: "rejected" },
  });
  assert.equal(result.status, "rejected");
});

test("approval/rejection reject invalid states, missing orders, and inactive approvers", async () => {
  const invalidState = createServiceHarness({
    order: { id: 77n, status: "draft", items: [], approvals: [] },
  });
  await assert.rejects(
    invalidState.service.approve(77n, 50n),
    ConflictException,
  );
  assert.equal(invalidState.getApprovalArgs(), undefined);

  const missing = createServiceHarness({ order: null });
  await assert.rejects(missing.service.approve(77n, 50n), NotFoundException);

  const inactive = createServiceHarness({
    actor: { id: 50n, isActive: false },
  });
  await assert.rejects(inactive.service.reject(77n, 50n), NotFoundException);
  assert.equal(inactive.getUpdateArgs(), undefined);
});

test("conditional state update prevents a stale approval from creating a decision", async () => {
  const harness = createServiceHarness({ transitionCount: 0 });
  await assert.rejects(harness.service.approve(77n, 50n), ConflictException);
  assert.equal(harness.getApprovalArgs(), undefined);
});

test("a purchase-order creator cannot approve their own order, regardless of role", async () => {
  for (const actorId of [42n, 1n]) {
    const harness = createServiceHarness({
      order: {
        id: 77n,
        status: "pending_approval",
        createdById: actorId,
        items: [],
        approvals: [],
      },
    });

    await assert.rejects(
      harness.service.approve(77n, actorId),
      ForbiddenException,
    );
    assert.equal(harness.getUpdateArgs(), undefined);
    assert.equal(harness.getApprovalArgs(), undefined);
    assert.equal(harness.getAuditArgs(), undefined);
  }
});

test("approval is rejected for cancelled, rejected, received, closed, and other non-pending orders", async () => {
  for (const status of [
    "draft",
    "approved",
    "issued",
    "partially_received",
    "rejected",
    "received",
    "cancelled",
    "closed",
  ]) {
    const harness = createServiceHarness({
      order: { id: 77n, status, createdById: 60n, items: [], approvals: [] },
    });
    await assert.rejects(harness.service.approve(77n, 50n), ConflictException);
    assert.equal(harness.getUpdateArgs(), undefined, `status: ${status}`);
    assert.equal(harness.getApprovalArgs(), undefined, `status: ${status}`);
    assert.equal(harness.getAuditArgs(), undefined, `status: ${status}`);
  }
});

test("cancel records the authenticated actor and previous/new status in the audit log", async () => {
  const harness = createServiceHarness({
    order: {
      id: 77n,
      status: "approved",
      items: [{ quantity: 2, unitPrice: "10.25" }],
      approvals: [],
    },
  });
  const result = (await harness.service.cancel(77n, 50n)) as any;

  assert.deepEqual(harness.getUpdateArgs()?.data, { status: "cancelled" });
  assert.deepEqual(harness.getAuditArgs()?.data, {
    actorId: 50n,
    action: "purchase_order.cancelled",
    entityType: "purchase_order",
    entityId: "77",
    oldValues: { status: "approved" },
    newValues: { status: "cancelled" },
  });
  assert.equal(result.status, "cancelled");
});

test("cancel rejects terminal/issued states and inactive actors", async () => {
  for (const status of [
    "rejected",
    "issued",
    "partially_received",
    "received",
    "cancelled",
  ]) {
    const harness = createServiceHarness({
      order: { id: 77n, status, items: [], approvals: [] },
    });
    await assert.rejects(harness.service.cancel(77n, 50n), ConflictException);
    assert.equal(harness.getAuditArgs(), undefined);
  }

  const inactive = createServiceHarness({
    actor: { id: 50n, isActive: false },
  });
  await assert.rejects(inactive.service.cancel(77n, 50n), NotFoundException);
  assert.equal(inactive.getUpdateArgs(), undefined);
});

test("PostgreSQL migration rejects update and delete attempts against purchase-order items", async () => {
  const migration = await readFile(
    new URL(
      "../prisma/migrations/20261216_immutable_purchase_order_items/migration.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const normalized = migration.replace(/\s+/g, " ");
  assert.match(
    normalized,
    /BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_items/,
  );
  assert.match(normalized, /can only be added while the order is a draft/);
  assert.match(normalized, /Purchase order items are immutable/);
  assert.match(
    normalized,
    /BEFORE UPDATE OR DELETE ON purchase_order_approvals/,
  );
  assert.match(normalized, /approval decisions are immutable/);
});
