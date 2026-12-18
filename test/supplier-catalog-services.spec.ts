import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import type { PrismaService } from "../src/prisma/prisma.service.js";
import { SuppliersService } from "../src/modules/suppliers/suppliers.service.js";
import { SupplierProductsService } from "../src/modules/suppliers/supplier-products.service.js";
import { CategoriesService } from "../src/modules/products/categories.service.js";
import { ProductsService } from "../src/modules/products/products.service.js";
import { CreateSupplierDto } from "../src/modules/suppliers/dto/create-supplier.dto.js";
import { CreateProductDto } from "../src/modules/products/dto/create-product.dto.js";
import { UpdateProductDto } from "../src/modules/products/dto/update-product.dto.js";
import { CreateSupplierProductDto } from "../src/modules/suppliers/dto/create-supplier-product.dto.js";
import {
  getPaginationWindow,
  toPaginatedResult,
} from "../src/common/utils/pagination.js";
import { createPrismaTestingService } from "./helpers/testing-module.js";

function prismaStub(value: Record<string, unknown>): PrismaService {
  return value as unknown as PrismaService;
}

test("supplier create trims the supplier name and creates nested contacts", async () => {
  let createArgs: Record<string, any> | undefined;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: {
        create: async (args: Record<string, any>) => {
          createArgs = args;
          return { id: 1n, ...args.data };
        },
      },
    }),
  );

  await service.create({
    name: "  Nile Office Supplies  ",
    contacts: [
      {
        name: "Mona Hassan",
        email: "mona@example.com",
        isPrimary: true,
      },
    ],
  });

  assert.equal(createArgs?.data.name, "Nile Office Supplies");
  assert.deepEqual(createArgs?.data.contacts.create, [
    {
      name: "Mona Hassan",
      email: "mona@example.com",
      phone: null,
      jobTitle: null,
      isPrimary: true,
    },
  ]);
});

test("supplier create rejects more than one primary contact before writing", async () => {
  let writes = 0;
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      supplier: {
        create: async () => {
          writes += 1;
          return {};
        },
      },
    }),
  );

  await assert.rejects(
    service.create({
      name: "Nile Office Supplies",
      contacts: [
        { name: "Mona Hassan", isPrimary: true },
        { name: "Omar Ali", isPrimary: true },
      ],
    }),
    BadRequestException,
  );
  assert.equal(writes, 0);
});

test("creating a primary supplier contact clears the previous primary in the same transaction", async () => {
  let resetArgs: Record<string, any> | undefined;
  let createArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    supplier: {
      findUnique: async () => ({ isActive: true }),
    },
    supplierContact: {
      updateMany: async (args: Record<string, any>) => {
        resetArgs = args;
        return { count: 1 };
      },
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 11n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  const created = await service.createContact(1n, {
    name: "Mona Hassan",
    isPrimary: true,
  });

  assert.deepEqual(resetArgs?.where, {
    supplierId: 1n,
    isPrimary: true,
    isActive: true,
  });
  assert.equal(resetArgs?.data.isPrimary, false);
  assert.equal(createArgs?.data.supplierId, 1n);
  assert.equal(createArgs?.data.isPrimary, true);
  assert.equal((created as { id: bigint }).id, 11n);
});

test("supplier contact creation rejects inactive suppliers", async () => {
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: false }) },
    supplierContact: {
      create: async () => {
        throw new Error(
          "A contact must not be created for an inactive supplier",
        );
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.createContact(1n, { name: "Mona Hassan" }),
    NotFoundException,
  );
});

test("category archive refuses to archive a category that contains active products", async () => {
  let updateCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({
        id: 4n,
        isActive: true,
        _count: { products: 2 },
      }),
      update: async () => {
        updateCalled = true;
        return {};
      },
    },
    product: { count: async () => 1 },
  };
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(service.archive(4n), ConflictException);
  assert.equal(updateCalled, false);
});

test("category archive soft-deletes an empty category", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({
        id: 4n,
        isActive: true,
        _count: { products: 0 },
      }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 4n, isActive: false };
      },
    },
    product: { count: async () => 0 },
  };
  const service = await createPrismaTestingService(
    CategoriesService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  const archived = await service.archive(4n);
  assert.deepEqual(updateArgs?.data, { isActive: false });
  assert.equal((archived as { isActive: boolean }).isActive, false);
});

test("product create requires an active category and stores the category relation", async () => {
  let createArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    category: {
      findUnique: async () => ({ isActive: true }),
    },
    product: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { id: 12n, ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await service.create({
    sku: "PAPER-A4-80G",
    name: "A4 Copy Paper 80gsm",
    categoryId: "4",
    unitPrice: 145.75,
  });

  assert.equal(createArgs?.data.categoryId, 4n);
  assert.equal(createArgs?.data.unitPrice, 145.75);
});

test("product create rejects an archived category", async () => {
  const transaction = {
    $queryRaw: async () => [],
    category: { findUnique: async () => ({ isActive: false }) },
    product: {
      create: async () => {
        throw new Error(
          "A product must not be created under an archived category",
        );
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.create({
      sku: "PAPER-A4-80G",
      name: "A4 Copy Paper 80gsm",
      categoryId: "4",
      unitPrice: 145.75,
    }),
    NotFoundException,
  );
});

test("supplier-product create stores the supplier-specific SKU and price", async () => {
  let createArgs: Record<string, any> | undefined;
  let lockedRows = 0;
  const transaction = {
    $queryRaw: async () => {
      lockedRows += 1;
      return [];
    },
    supplier: { findUnique: async () => ({ isActive: true }) },
    product: { findUnique: async () => ({ isActive: true }) },
    supplierProduct: {
      create: async (args: Record<string, any>) => {
        createArgs = args;
        return { ...args.data };
      },
    },
  };
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await service.create(1n, {
    productId: "12",
    supplierSku: "NILE-PAPER-A4",
    unitPrice: 125.5,
  });

  assert.equal(lockedRows, 2);
  assert.deepEqual(createArgs?.data, {
    supplierId: 1n,
    productId: 12n,
    supplierSku: "NILE-PAPER-A4",
    unitPrice: 125.5,
  });
});

test("supplier deactivation soft-deletes an active supplier", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    supplier: {
      findUnique: async () => ({ id: 1n, isActive: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 1n, isActive: false };
      },
    },
  };
  const service = await createPrismaTestingService(
    SuppliersService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  const deactivated = await service.deactivate(1n);
  assert.deepEqual(updateArgs?.data, { isActive: false });
  assert.equal((deactivated as { isActive: boolean }).isActive, false);
});

test("product update rejects moving a product into an archived category", async () => {
  let updateCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    product: {
      findUnique: async () => ({ id: 12n, isActive: true }),
      update: async () => {
        updateCalled = true;
        return {};
      },
    },
    category: { findUnique: async () => ({ isActive: false }) },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.update(12n, { categoryId: "4" } as UpdateProductDto),
    NotFoundException,
  );
  assert.equal(updateCalled, false);
});

test("product archive soft-deletes an active product", async () => {
  let updateArgs: Record<string, any> | undefined;
  const transaction = {
    $queryRaw: async () => [],
    product: {
      findUnique: async () => ({ id: 12n, isActive: true }),
      update: async (args: Record<string, any>) => {
        updateArgs = args;
        return { id: 12n, isActive: false };
      },
    },
  };
  const service = await createPrismaTestingService(
    ProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  const archived = await service.archive(12n);
  assert.deepEqual(updateArgs?.where, { id: 12n });
  assert.deepEqual(updateArgs?.data, { isActive: false });
  assert.equal((archived as { isActive: boolean }).isActive, false);
});

test("supplier-product creation rejects an inactive supplier before writing", async () => {
  let createCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: false }) },
    product: { findUnique: async () => ({ isActive: true }) },
    supplierProduct: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.create(1n, {
      productId: "12",
      supplierSku: "NILE-PAPER-A4",
      unitPrice: 125.5,
    }),
    NotFoundException,
  );
  assert.equal(createCalled, false);
});

test("supplier-product creation rejects an archived product before writing", async () => {
  let createCalled = false;
  const transaction = {
    $queryRaw: async () => [],
    supplier: { findUnique: async () => ({ isActive: true }) },
    product: { findUnique: async () => ({ isActive: false }) },
    supplierProduct: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };
  const service = await createPrismaTestingService(
    SupplierProductsService,
    prismaStub({
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    }),
  );

  await assert.rejects(
    service.create(1n, {
      productId: "12",
      supplierSku: "NILE-PAPER-A4",
      unitPrice: 125.5,
    }),
    NotFoundException,
  );
  assert.equal(createCalled, false);
});

test("pagination calculates a stable window and response metadata", () => {
  const window = getPaginationWindow({
    page: 3,
    pageSize: 10,
    sortOrder: "desc",
  });
  assert.deepEqual(window, {
    page: 3,
    pageSize: 10,
    skip: 20,
    take: 10,
    sortOrder: "desc",
  });

  const result = toPaginatedResult([{ id: "a" }], 21, window, "name");
  assert.deepEqual(result.meta, {
    page: 3,
    pageSize: 10,
    totalItems: 21,
    totalPages: 3,
    sortBy: "name",
    sortOrder: "desc",
  });
});

test("DTO validation rejects malformed nested contacts and invalid prices", async () => {
  const supplier = plainToInstance(CreateSupplierDto, {
    name: "Nile Office Supplies",
    contacts: [{ name: "Mona Hassan", email: "not-an-email" }],
  });
  const supplierErrors = await validate(supplier);
  assert.ok(supplierErrors.length > 0);

  const product = plainToInstance(CreateProductDto, {
    sku: "PAPER-A4-80G",
    name: "A4 Copy Paper 80gsm",
    categoryId: "4",
    unitPrice: 0,
  });
  assert.ok((await validate(product)).length > 0);

  const offer = plainToInstance(CreateSupplierProductDto, {
    productId: "0",
    supplierSku: "NILE-PAPER-A4",
    unitPrice: 125.5,
  });
  assert.ok((await validate(offer)).length > 0);
});
