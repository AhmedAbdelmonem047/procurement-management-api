import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "../src/generated/prisma/client.js";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type { PrismaService } from "../src/prisma/prisma.service.js";
import { SuppliersService } from "../src/modules/suppliers/suppliers.service.js";
import { SupplierProductsService } from "../src/modules/suppliers/supplier-products.service.js";
import { CategoriesService } from "../src/modules/products/categories.service.js";
import { ProductsService } from "../src/modules/products/products.service.js";
import { createPrismaTestingService } from "./helpers/testing-module.js";

function prismaStub(value: Record<string, unknown>): PrismaService {
  return value as unknown as PrismaService;
}

function callbackTransaction(transaction: Record<string, any>) {
  return {
    $transaction: async (callback: (tx: Record<string, any>) => unknown) =>
      callback(transaction),
  };
}

function arrayTransaction() {
  return {
    $transaction: async (operations: Promise<unknown>[]) =>
      Promise.all(operations),
  };
}

// Supplier lifecycle and contact-management rules.
test("supplier creation omits nested contacts when none are supplied", async () => {
  let createArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: {
        create: async (args: Record<string, any>) => {
          createArgs = args;
          return { id: 5n, ...args.data };
        },
      },
    }),
  );

  await service.create({ name: "  Cedar Stationery  " });

  assert.equal(createArgs?.data.name, "Cedar Stationery");
  assert.equal(createArgs?.data.contacts, undefined);
});

test("supplier listing applies trimmed search, active filter, stable ordering, and pagination", async () => {
  let findManyArgs: Record<string, any> | undefined;
  let countArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: {
        findMany: async (args: Record<string, any>) => {
          findManyArgs = args;
          return [{ id: 8n, name: "Cedar Supplies" }];
        },
        count: async (args: Record<string, any>) => {
          countArgs = args;
          return 11;
        },
      },
      ...arrayTransaction(),
    }),
  );

  const result = await service.findAll({
    search: "  Cedar  ",
    isActive: true,
    page: 2,
    pageSize: 5,
    sortBy: "updatedAt",
    sortOrder: "desc",
  });

  assert.deepEqual(findManyArgs?.where, {
    isActive: true,
    name: { contains: "Cedar", mode: "insensitive" },
  });
  assert.deepEqual(countArgs?.where, findManyArgs?.where);
  assert.equal(findManyArgs?.skip, 5);
  assert.equal(findManyArgs?.take, 5);
  assert.deepEqual(findManyArgs?.orderBy, [
    { updatedAt: "desc" },
    { id: "asc" },
  ]);
  assert.deepEqual(findManyArgs?.include.contacts.where, { isActive: true });
  assert.equal(result.meta.totalItems, 11);
  assert.equal(result.meta.totalPages, 3);
});

test("supplier detail lookup returns not found for an unknown supplier", async () => {
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({ supplier: { findUnique: async () => null } }),
  );

  await assert.rejects(service.findOne(404n), NotFoundException);
});

test("supplier update trims the name and updates only an active supplier inside a transaction", async () => {
  let updateArgs: Record<string, any> | undefined;
  let locked = false;
  const transaction = {
    $queryRaw: async () => {
      locked = true;
      return [];
    },
    supplier: {
      findUnique: async () => ({ id: 3n, isActive: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 3n, name: args.data.name, isActive: true };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  const updated = await service.update(3n, { name: "  Atlas Trading  " });

  assert.equal(locked, true);
  assert.deepEqual(updateArgs?.where, { id: 3n });
  assert.deepEqual(updateArgs?.data, { name: "Atlas Trading" });
  assert.equal((updated as { name: string }).name, "Atlas Trading");
});

test("supplier update rejects empty changes and inactive suppliers without writing", async () => {
  let writes = 0;
  const transaction = {
    $queryRaw: async () => [],
    supplier: {
      findUnique: async () => ({ id: 3n, isActive: false }),
      update: async () => {
        writes += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  await assert.rejects(service.update(3n, {}), BadRequestException);
  await assert.rejects(
    service.update(3n, { name: "New name" }),
    NotFoundException,
  );
  assert.equal(writes, 0);
});

test("supplier deactivation is idempotent for an already inactive supplier", async () => {
  let lookups = 0;
  let updates = 0;
  const transaction = {
    $queryRaw: async () => [],
    supplier: {
      findUnique: async () => {
        lookups += 1;
        return { id: 3n, isActive: false };
      },
      update: async () => {
        updates += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.deactivate(3n);

  assert.equal(lookups, 2);
  assert.equal(updates, 0);
  assert.equal((result as { isActive: boolean }).isActive, false);
});

test("supplier contact listing verifies its parent and searches active-state-filtered contact fields", async () => {
  let contactArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: { findUnique: async () => ({ id: 3n }) },
      supplierContact: {
        findMany: async (args: Record<string, any>) => {
          contactArgs = args;
          return [{ id: 9n, name: "Mona Hassan" }];
        },
        count: async () => 1,
      },
      ...arrayTransaction(),
    }),
  );

  const result = await service.findContacts(3n, {
    search: "  mona@example.com ",
    isActive: false,
    page: 1,
    pageSize: 10,
    sortOrder: "desc",
  });

  assert.deepEqual(contactArgs?.where, {
    supplierId: 3n,
    isActive: false,
    OR: [
      { name: { contains: "mona@example.com", mode: "insensitive" } },
      { email: { contains: "mona@example.com", mode: "insensitive" } },
      { phone: { contains: "mona@example.com", mode: "insensitive" } },
    ],
  });
  assert.deepEqual(contactArgs?.orderBy, [
    { isPrimary: "desc" },
    { name: "desc" },
    { id: "asc" },
  ]);
  assert.equal(result.meta.sortBy, "isPrimary,name");
});

test("supplier contact listing rejects an unknown supplier before querying contacts", async () => {
  let contactQueries = 0;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: { findUnique: async () => null },
      supplierContact: {
        findMany: async () => {
          contactQueries += 1;
          return [];
        },
        count: async () => 0,
      },
      ...arrayTransaction(),
    }),
  );

  await assert.rejects(service.findContacts(404n, {}), NotFoundException);
  assert.equal(contactQueries, 0);
});

test("creating a non-primary supplier contact preserves the current primary and normalizes optional fields", async () => {
  let resetCalls = 0;
  let createArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: true }) },
    supplierContact: {
      updateMany: async () => {
        resetCalls += 1;
        return { count: 1 };
      },
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 10n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  await service.createContact(3n, { name: "Omar Ali" });

  assert.equal(resetCalls, 0);
  assert.deepEqual(createArgs?.data, {
    supplierId: 3n,
    name: "Omar Ali",
    email: null,
    phone: null,
    jobTitle: null,
    isPrimary: false,
  });
});

test("updating a contact to primary clears only other active primary contacts for the same supplier", async () => {
  let resetArgs: Record<string, any> | undefined;
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: true }) },
    supplierContact: {
      findFirst: async () => ({ id: 10n, supplierId: 3n, isActive: true }),
      updateMany: async (args: Record<string, any>) => {
        resetArgs = args;
        return { count: 1 };
      },
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 10n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  await service.updateContact(3n, 10n, {
    isPrimary: true,
    phone: "+20100000000",
  });

  assert.deepEqual(resetArgs?.where, {
    supplierId: 3n,
    isActive: true,
    isPrimary: true,
    id: { not: 10n },
  });
  assert.deepEqual(resetArgs?.data, { isPrimary: false });
  assert.deepEqual(updateArgs?.where, { id: 10n });
  assert.deepEqual(updateArgs?.data, {
    name: undefined,
    email: undefined,
    phone: "+20100000000",
    jobTitle: undefined,
    isPrimary: true,
  });
});

test("contact update rejects a contact outside the supplier or an inactive supplier", async () => {
  let contactLookupCalls = 0;
  let updates = 0;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: true }) },
    supplierContact: {
      findFirst: async () => {
        contactLookupCalls += 1;
        return null;
      },
      update: async () => {
        updates += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  await assert.rejects(
    service.updateContact(3n, 999n, { name: "Wrong supplier" }),
    NotFoundException,
  );
  assert.equal(contactLookupCalls, 1);
  assert.equal(updates, 0);
});

test("contact deactivation clears primary status as well as active status", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ id: 3n }) },
    supplierContact: {
      findFirst: async () => ({ id: 10n, isActive: true, isPrimary: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 10n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.deactivateContact(3n, 10n);

  assert.deepEqual(updateArgs?.where, { id: 10n });
  assert.deepEqual(updateArgs?.data, { isActive: false, isPrimary: false });
  assert.equal((result as { isActive: boolean }).isActive, false);
});

test("contact deactivation is idempotent and does not rewrite an inactive contact", async () => {
  let updates = 0;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ id: 3n }) },
    supplierContact: {
      findFirst: async () => ({ id: 10n, isActive: false, isPrimary: false }),
      update: async () => {
        updates += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.deactivateContact(3n, 10n);

  assert.equal(updates, 0);
  assert.equal((result as { isActive: boolean }).isActive, false);
});

// Category and product lifecycle, filtering, and relationship behavior.
test("category creation stores a null description when it is omitted", async () => {
  let createArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub({
      category: {
        create: async (args: Record<string, any>) => {
          createArgs = args;
          return { id: 4n, ...args.data };
        },
      },
    }),
  );

  await service.create({ name: "Office Supplies" });

  assert.deepEqual(createArgs?.data, {
    name: "Office Supplies",
    description: null,
  });
});

test("category listing searches name and description and applies active-state pagination", async () => {
  let findArgs: Record<string, any> | undefined;
  let countArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub({
      category: {
        findMany: async (args: Record<string, any>) => {
          findArgs = args;
          return [{ id: 4n, name: "Office Supplies" }];
        },
        count: async (args: Record<string, any>) => {
          countArgs = args;
          return 6;
        },
      },
      ...arrayTransaction(),
    }),
  );

  const result = await service.findAll({
    search: "  office  ",
    isActive: false,
    page: 2,
    pageSize: 2,
    sortOrder: "desc",
  });

  assert.deepEqual(findArgs?.where, {
    isActive: false,
    OR: [
      { name: { contains: "office", mode: "insensitive" } },
      { description: { contains: "office", mode: "insensitive" } },
    ],
  });
  assert.deepEqual(countArgs?.where, findArgs?.where);
  assert.equal(findArgs?.skip, 2);
  assert.equal(findArgs?.take, 2);
  assert.deepEqual(findArgs?.orderBy, [{ name: "desc" }, { id: "asc" }]);
  assert.equal(result.meta.totalPages, 3);
});

test("category detail lookup rejects an unknown category", async () => {
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub({ category: { findUnique: async () => null } }),
  );

  await assert.rejects(service.findOne(404n), NotFoundException);
});

test("category update persists supplied fields for an active category", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({ id: 4n, isActive: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 4n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.update(4n, {
    description: "Paper and stationery",
  });

  assert.deepEqual(updateArgs?.where, { id: 4n });
  assert.deepEqual(updateArgs?.data, {
    name: undefined,
    description: "Paper and stationery",
  });
  assert.equal(
    (result as { description: string }).description,
    "Paper and stationery",
  );
});

test("category update rejects empty changes and archived categories", async () => {
  let writes = 0;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({ id: 4n, isActive: false }),
      update: async () => {
        writes += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub(callbackTransaction(transaction)),
  );

  await assert.rejects(service.update(4n, {}), BadRequestException);
  await assert.rejects(
    service.update(4n, { name: "Archived" }),
    NotFoundException,
  );
  assert.equal(writes, 0);
});

test("category archive is idempotent when the category is already archived", async () => {
  let updates = 0;
  let productCountCalls = 0;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({
        id: 4n,
        isActive: false,
        _count: { products: 2 },
      }),
      update: async () => {
        updates += 1;
        return {};
      },
    },
    product: {
      count: async () => {
        productCountCalls += 1;
        return 0;
      },
    },
  };
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.archive(4n);

  assert.equal((result as { isActive: boolean }).isActive, false);
  assert.equal(productCountCalls, 0);
  assert.equal(updates, 0);
});

test("product listing applies SKU/name search, category and active filters, and the requested sort", async () => {
  let findArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      product: {
        findMany: async (args: Record<string, any>) => {
          findArgs = args;
          return [{ id: 12n, sku: "PAPER-A4-80G" }];
        },
        count: async () => 4,
      },
      ...arrayTransaction(),
    }),
  );

  const result = await service.findAll({
    search: "  paper  ",
    categoryId: "4",
    isActive: true,
    page: 2,
    pageSize: 2,
    sortBy: "unitPrice",
    sortOrder: "desc",
  });

  assert.deepEqual(findArgs?.where, {
    isActive: true,
    categoryId: 4n,
    OR: [
      { sku: { contains: "paper", mode: "insensitive" } },
      { name: { contains: "paper", mode: "insensitive" } },
    ],
  });
  assert.equal(findArgs?.skip, 2);
  assert.equal(findArgs?.take, 2);
  assert.deepEqual(findArgs?.orderBy, [{ unitPrice: "desc" }, { id: "asc" }]);
  assert.equal(result.meta.sortBy, "unitPrice");
});

test("product detail includes supplier offer and category context and rejects unknown products", async () => {
  let findArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      product: {
        findUnique: async (args: Record<string, any>) => {
          findArgs = args;
          return { id: 12n, supplierProducts: [] };
        },
      },
    }),
  );

  await service.findOne(12n);

  assert.deepEqual(findArgs?.where, { id: 12n });
  assert.equal(
    findArgs?.include.supplierProducts.include.supplier.select.isActive,
    true,
  );

  const missing = await createPrismaTestingService(
    ProductsService,
    prismaStub({ product: { findUnique: async () => null } }),
  );
  await assert.rejects(missing.findOne(404n), NotFoundException);
});

test("product update changes only provided fields for an active product", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    product: {
      findUnique: async () => ({ id: 12n, isActive: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return {
          id: 12n,
          ...args.data,
          unitPrice: new Prisma.Decimal("155.25"),
        };
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.update(12n, { unitPrice: 155.25 });

  assert.deepEqual(updateArgs?.where, { id: 12n });
  assert.deepEqual(updateArgs?.data, {
    sku: undefined,
    name: undefined,
    categoryId: undefined,
    unitPrice: 155.25,
  });
  assert.ok(result.unitPrice instanceof Prisma.Decimal);
  assert.equal(result.unitPrice.toFixed(2), "155.25");
});

test("product update rejects empty changes and missing or inactive products", async () => {
  let writes = 0;
  const transaction = {
    $queryRaw: async () => [],
    product: {
      findUnique: async () => ({ id: 12n, isActive: false }),
      update: async () => {
        writes += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub(callbackTransaction(transaction)),
  );

  await assert.rejects(service.update(12n, {}), BadRequestException);
  await assert.rejects(
    service.update(12n, { name: "Archived product" }),
    NotFoundException,
  );
  assert.equal(writes, 0);
});

test("product archive returns an already archived product without writing again", async () => {
  let lookups = 0;
  let updates = 0;
  const transaction = {
    $queryRaw: async () => [],
    product: {
      findUnique: async () => {
        lookups += 1;
        return { id: 12n, isActive: false };
      },
      update: async () => {
        updates += 1;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.archive(12n);

  assert.equal(lookups, 2);
  assert.equal(updates, 0);
  assert.equal((result as { isActive: boolean }).isActive, false);
});

// Supplier-specific offer maintenance and purchase-order referential safety.
test("supplier offer listing filters all supported searchable fields and sorts by unit price", async () => {
  let findArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplier: { findUnique: async () => ({ id: 3n }) },
      supplierProduct: {
        findMany: async (args: Record<string, any>) => {
          findArgs = args;
          return [{ supplierId: 3n, productId: 12n }];
        },
        count: async () => 2,
      },
      ...arrayTransaction(),
    }),
  );

  const result = await service.findAll(3n, {
    search: "  a4  ",
    page: 1,
    pageSize: 5,
    sortBy: "unitPrice",
    sortOrder: "desc",
  });

  assert.deepEqual(findArgs?.where, {
    supplierId: 3n,
    OR: [
      { supplierSku: { contains: "a4", mode: "insensitive" } },
      { product: { sku: { contains: "a4", mode: "insensitive" } } },
      { product: { name: { contains: "a4", mode: "insensitive" } } },
    ],
  });
  assert.deepEqual(findArgs?.orderBy, [{ unitPrice: "desc" }, { id: "asc" }]);
  assert.equal(result.meta.sortBy, "unitPrice");
});

test("supplier offer listing rejects an unknown supplier", async () => {
  let offerQueries = 0;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplier: { findUnique: async () => null },
      supplierProduct: {
        findMany: async () => {
          offerQueries += 1;
          return [];
        },
        count: async () => 0,
      },
      ...arrayTransaction(),
    }),
  );

  await assert.rejects(service.findAll(404n, {}), NotFoundException);
  assert.equal(offerQueries, 0);
});

test("supplier offer detail lookup returns not found when the composite key does not exist", async () => {
  let findArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplierProduct: {
        findUnique: async (args: Record<string, any>) => {
          findArgs = args;
          return null;
        },
      },
    }),
  );

  await assert.rejects(service.findOne(3n, 12n), NotFoundException);
  assert.deepEqual(findArgs?.where, {
    supplierId_productId: { supplierId: 3n, productId: 12n },
  });
});

test("supplier offer update persists supplier-specific SKU and price after validating both active parents", async () => {
  let updateArgs: Record<string, any> | undefined;
  let locks = 0;
  const transaction = {
    $queryRaw: async () => {
      locks += 1;
      return [];
    },
    supplier: { findUnique: async () => ({ isActive: true }) },
    product: { findUnique: async () => ({ isActive: true }) },
    supplierProduct: {
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return {
          supplierId: 3n,
          productId: 12n,
          ...args.data,
          unitPrice: new Prisma.Decimal("132.50"),
        };
      },
    },
  };
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub(callbackTransaction(transaction)),
  );

  const result = await service.update(3n, 12n, {
    supplierSku: "CEDAR-A4-80G",
    unitPrice: 132.5,
  });

  assert.equal(locks, 2);
  assert.deepEqual(updateArgs?.where, {
    supplierId_productId: { supplierId: 3n, productId: 12n },
  });
  assert.deepEqual(updateArgs?.data, {
    supplierSku: "CEDAR-A4-80G",
    unitPrice: 132.5,
  });
  assert.ok(result.unitPrice instanceof Prisma.Decimal);
  assert.equal(result.unitPrice.toFixed(2), "132.50");
});

test("supplier offer update rejects empty changes before opening a transaction", async () => {
  let transactions = 0;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      $transaction: async () => {
        transactions += 1;
        return {};
      },
    }),
  );

  await assert.rejects(service.update(3n, 12n, {}), BadRequestException);
  assert.equal(transactions, 0);
});

test("supplier offer removal refuses offers referenced by purchase orders", async () => {
  let deleteCalls = 0;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplierProduct: {
        findUnique: async () => ({
          id: 44n,
          purchaseOrderItems: [{ id: 91n }],
        }),
        delete: async () => {
          deleteCalls += 1;
          return {};
        },
      },
    }),
  );

  await assert.rejects(service.remove(3n, 12n), ConflictException);
  assert.equal(deleteCalls, 0);
});

test("supplier offer removal deletes an unreferenced offer and returns its natural key", async () => {
  let deleteArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplierProduct: {
        findUnique: async () => ({ id: 44n, purchaseOrderItems: [] }),
        delete: async (args: Record<string, any>) => {
          deleteArgs = args;
          return { id: 44n };
        },
      },
    }),
  );

  const result = await service.remove(3n, 12n);

  assert.deepEqual(deleteArgs?.where, { id: 44n });
  assert.deepEqual(result, { deleted: true, supplierId: 3n, productId: 12n });
});

test("supplier offer removal returns not found for an absent offer", async () => {
  let deleteCalls = 0;
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      supplierProduct: {
        findUnique: async () => null,
        delete: async () => {
          deleteCalls += 1;
          return {};
        },
      },
    }),
  );

  await assert.rejects(service.remove(3n, 404n), NotFoundException);
  assert.equal(deleteCalls, 0);
});
