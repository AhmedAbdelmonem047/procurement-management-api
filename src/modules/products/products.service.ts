import {
  BadRequestException,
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
import { CreateProductDto } from "./dto/create-product.dto.js";
import { UpdateProductDto } from "./dto/update-product.dto.js";
import { ListProductsQueryDto } from "./dto/list-products-query.dto.js";

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CatalogCacheService,
  ) {}

  async create(dto: CreateProductDto) {
    const categoryId = BigInt(dto.categoryId);

    const created = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM categories WHERE id = ${categoryId} FOR UPDATE`;
      const category = await transaction.category.findUnique({
        where: { id: categoryId },
        select: { isActive: true },
      });
      if (!category || !category.isActive) {
        throw new NotFoundException("Active category not found");
      }

      return transaction.product.create({
        data: {
          sku: dto.sku,
          name: dto.name,
          categoryId,
          unitPrice: dto.unitPrice,
        },
        include: { category: true },
      });
    });
    await this.cache?.invalidate();
    return created;
  }

  async findAll(query: ListProductsQueryDto) {
    return this.cache
      ? this.cache.remember("products:list", query, () =>
          this.findAllUncached(query),
        )
      : this.findAllUncached(query);
  }

  private async findAllUncached(query: ListProductsQueryDto) {
    const window = getPaginationWindow(query);
    const sortBy = query.sortBy ?? "name";
    const search = query.search?.trim();
    const where: Prisma.ProductWhereInput = {
      isActive: query.isActive,
      categoryId: query.categoryId ? BigInt(query.categoryId) : undefined,
      OR: search
        ? [
            { sku: { contains: search, mode: "insensitive" } },
            { name: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = [
      sortBy === "sku"
        ? { sku: window.sortOrder }
        : sortBy === "unitPrice"
          ? { unitPrice: window.sortOrder }
          : sortBy === "createdAt"
            ? { createdAt: window.sortOrder }
            : sortBy === "updatedAt"
              ? { updatedAt: window.sortOrder }
              : { name: window.sortOrder },
      { id: "asc" },
    ];

    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        skip: window.skip,
        take: window.take,
        orderBy,
        include: { category: true },
      }),
      this.prisma.product.count({ where }),
    ]);

    return toPaginatedResult(data, totalItems, window, sortBy);
  }

  async findOne(id: bigint) {
    return this.cache
      ? this.cache.remember("products:detail", id.toString(), () =>
          this.findOneUncached(id),
        )
      : this.findOneUncached(id);
  }

  private async findOneUncached(id: bigint) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        supplierProducts: {
          include: {
            supplier: {
              select: { id: true, name: true, isActive: true },
            },
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException("Product not found");
    }

    return product;
  }

  async update(id: bigint, dto: UpdateProductDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        "At least one product field must be provided",
      );
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM products WHERE id = ${id} FOR UPDATE`;
      const product = await transaction.product.findUnique({ where: { id } });
      if (!product || !product.isActive) {
        throw new NotFoundException("Active product not found");
      }

      const categoryId = dto.categoryId ? BigInt(dto.categoryId) : undefined;
      if (categoryId !== undefined) {
        await transaction.$queryRaw`SELECT id FROM categories WHERE id = ${categoryId} FOR UPDATE`;
        const category = await transaction.category.findUnique({
          where: { id: categoryId },
          select: { isActive: true },
        });
        if (!category || !category.isActive) {
          throw new NotFoundException("Active category not found");
        }
      }

      return transaction.product.update({
        where: { id },
        data: {
          sku: dto.sku,
          name: dto.name,
          categoryId,
          unitPrice: dto.unitPrice,
        },
        include: { category: true },
      });
    });
    await this.cache?.invalidate();
    return updated;
  }

  async archive(id: bigint) {
    const archived = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM products WHERE id = ${id} FOR UPDATE`;
      const product = await transaction.product.findUnique({ where: { id } });
      if (!product) {
        throw new NotFoundException("Product not found");
      }

      if (!product.isActive) {
        return transaction.product.findUnique({
          where: { id },
          include: {
            category: true,
            supplierProducts: {
              include: {
                supplier: {
                  select: { id: true, name: true, isActive: true },
                },
              },
            },
          },
        });
      }

      return transaction.product.update({
        where: { id },
        data: { isActive: false },
        include: {
          category: true,
          supplierProducts: {
            include: {
              supplier: {
                select: { id: true, name: true, isActive: true },
              },
            },
          },
        },
      });
    });
    await this.cache?.invalidate();
    return archived;
  }
}
