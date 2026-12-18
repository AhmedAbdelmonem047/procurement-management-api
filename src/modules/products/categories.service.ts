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
import { CreateCategoryDto } from "./dto/create-category.dto.js";
import { UpdateCategoryDto } from "./dto/update-category.dto.js";
import { ListCategoriesQueryDto } from "./dto/list-categories-query.dto.js";

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CatalogCacheService,
  ) {}

  async create(dto: CreateCategoryDto) {
    const created = await this.prisma.category.create({
      data: {
        name: dto.name,
        description: dto.description ?? null,
      },
      include: { _count: { select: { products: true } } },
    });
    await this.cache?.invalidate();
    return created;
  }

  async findAll(query: ListCategoriesQueryDto) {
    return this.cache
      ? this.cache.remember("categories:list", query, () =>
          this.findAllUncached(query),
        )
      : this.findAllUncached(query);
  }

  private async findAllUncached(query: ListCategoriesQueryDto) {
    const window = getPaginationWindow(query);
    const sortBy = query.sortBy ?? "name";
    const search = query.search?.trim();
    const where: Prisma.CategoryWhereInput = {
      isActive: query.isActive,
      OR: search
        ? [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };

    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where,
        skip: window.skip,
        take: window.take,
        orderBy: [{ name: window.sortOrder }, { id: "asc" }],
        include: { _count: { select: { products: true } } },
      }),
      this.prisma.category.count({ where }),
    ]);

    return toPaginatedResult(data, totalItems, window, sortBy);
  }

  async findOne(id: bigint) {
    return this.cache
      ? this.cache.remember("categories:detail", id.toString(), () =>
          this.findOneUncached(id),
        )
      : this.findOneUncached(id);
  }

  private async findOneUncached(id: bigint) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });

    if (!category) {
      throw new NotFoundException("Category not found");
    }

    return category;
  }

  async update(id: bigint, dto: UpdateCategoryDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        "At least one category field must be provided",
      );
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM categories WHERE id = ${id} FOR UPDATE`;
      const category = await transaction.category.findUnique({ where: { id } });
      if (!category || !category.isActive) {
        throw new NotFoundException("Active category not found");
      }

      return transaction.category.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
        },
        include: { _count: { select: { products: true } } },
      });
    });
    await this.cache?.invalidate();
    return updated;
  }

  async archive(id: bigint) {
    const archived = await this.prisma.$transaction(async (transaction) => {
      // Product create/update operations take this same lock before assigning
      // a category, so an archive cannot race with a new active assignment.
      await transaction.$queryRaw`SELECT id FROM categories WHERE id = ${id} FOR UPDATE`;
      const category = await transaction.category.findUnique({
        where: { id },
        include: { _count: { select: { products: true } } },
      });
      if (!category) {
        throw new NotFoundException("Category not found");
      }

      if (!category.isActive) {
        return category;
      }

      const activeProducts = await transaction.product.count({
        where: { categoryId: id, isActive: true },
      });
      if (activeProducts > 0) {
        throw new ConflictException(
          "The category cannot be archived while it contains active products",
        );
      }

      return transaction.category.update({
        where: { id },
        data: { isActive: false },
        include: { _count: { select: { products: true } } },
      });
    });
    await this.cache?.invalidate();
    return archived;
  }
}
