import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import { CatalogCacheService } from "../../common/cache/catalog-cache.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  getPaginationWindow,
  toPaginatedResult,
} from "../../common/utils/pagination.js";
import { CreateSupplierProductDto } from "./dto/create-supplier-product.dto.js";
import { UpdateSupplierProductDto } from "./dto/update-supplier-product.dto.js";
import { ListSupplierProductsQueryDto } from "./dto/list-supplier-products-query.dto.js";

@Injectable()
export class SupplierProductsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CatalogCacheService,
  ) {}

  async create(supplierId: bigint, dto: CreateSupplierProductDto) {
    const productId = BigInt(dto.productId);

    const created = await this.prisma.$transaction(async (transaction) => {
      // Lock both parent rows so an offer cannot be added while either record
      // is being deactivated or archived. Lock order is always supplier, then product.
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE`;
      await transaction.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
      // An interactive Prisma transaction uses one PostgreSQL connection.
      // Keep these reads sequential instead of submitting concurrent queries
      // to the same pg client.
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { isActive: true },
      });
      const product = await transaction.product.findUnique({
        where: { id: productId },
        select: { isActive: true },
      });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }
      if (!product || !product.isActive) {
        throw new NotFoundException("Active product not found");
      }

      return transaction.supplierProduct.create({
        data: {
          supplierId,
          productId,
          supplierSku: dto.supplierSku,
          unitPrice: dto.unitPrice,
        },
        include: {
          product: {
            include: { category: true },
          },
        },
      });
    });
    await this.cache?.invalidate();
    return created;
  }

  async findAll(supplierId: bigint, query: ListSupplierProductsQueryDto) {
    await this.ensureSupplierExists(supplierId);
    const window = getPaginationWindow(query);
    const sortBy = query.sortBy ?? "supplierSku";
    const search = query.search?.trim();
    const where: Prisma.SupplierProductWhereInput = {
      supplierId,
      OR: search
        ? [
            { supplierSku: { contains: search, mode: "insensitive" } },
            { product: { sku: { contains: search, mode: "insensitive" } } },
            { product: { name: { contains: search, mode: "insensitive" } } },
          ]
        : undefined,
    };
    const orderBy: Prisma.SupplierProductOrderByWithRelationInput[] = [
      sortBy === "unitPrice"
        ? { unitPrice: window.sortOrder }
        : sortBy === "createdAt"
          ? { createdAt: window.sortOrder }
          : sortBy === "updatedAt"
            ? { updatedAt: window.sortOrder }
            : { supplierSku: window.sortOrder },
      { id: "asc" },
    ];

    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.supplierProduct.findMany({
        where,
        skip: window.skip,
        take: window.take,
        orderBy,
        include: {
          product: {
            include: { category: true },
          },
        },
      }),
      this.prisma.supplierProduct.count({ where }),
    ]);

    return toPaginatedResult(data, totalItems, window, sortBy);
  }

  async findOne(supplierId: bigint, productId: bigint) {
    const offer = await this.prisma.supplierProduct.findUnique({
      where: { supplierId_productId: { supplierId, productId } },
      include: {
        product: {
          include: { category: true },
        },
      },
    });

    if (!offer) {
      throw new NotFoundException("Supplier product offer not found");
    }

    return offer;
  }

  async update(
    supplierId: bigint,
    productId: bigint,
    dto: UpdateSupplierProductDto,
  ) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        "At least one supplier offer field must be provided",
      );
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE`;
      await transaction.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
      // An interactive Prisma transaction uses one PostgreSQL connection.
      // Keep these reads sequential instead of submitting concurrent queries
      // to the same pg client.
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { isActive: true },
      });
      const product = await transaction.product.findUnique({
        where: { id: productId },
        select: { isActive: true },
      });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }
      if (!product || !product.isActive) {
        throw new NotFoundException("Active product not found");
      }

      return transaction.supplierProduct.update({
        where: { supplierId_productId: { supplierId, productId } },
        data: {
          supplierSku: dto.supplierSku,
          unitPrice: dto.unitPrice,
        },
        include: {
          product: {
            include: { category: true },
          },
        },
      });
    });
    await this.cache?.invalidate();
    return updated;
  }

  async remove(supplierId: bigint, productId: bigint) {
    const offer = await this.prisma.supplierProduct.findUnique({
      where: { supplierId_productId: { supplierId, productId } },
      select: {
        id: true,
        purchaseOrderItems: { select: { id: true }, take: 1 },
      },
    });

    if (!offer) {
      throw new NotFoundException("Supplier product offer not found");
    }

    if (offer.purchaseOrderItems.length > 0) {
      throw new ConflictException(
        "The supplier offer cannot be removed because it is referenced by a purchase order",
      );
    }

    await this.prisma.supplierProduct.delete({ where: { id: offer.id } });
    await this.cache?.invalidate();
    return { deleted: true, supplierId, productId };
  }

  private async ensureSupplierExists(supplierId: bigint): Promise<void> {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true },
    });
    if (!supplier) {
      throw new NotFoundException("Supplier not found");
    }
  }
}
