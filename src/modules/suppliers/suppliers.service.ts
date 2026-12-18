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
import { CreateSupplierDto } from "./dto/create-supplier.dto.js";
import { UpdateSupplierDto } from "./dto/update-supplier.dto.js";
import { CreateSupplierContactDto } from "./dto/create-supplier-contact.dto.js";
import { UpdateSupplierContactDto } from "./dto/update-supplier-contact.dto.js";
import { ListSuppliersQueryDto } from "./dto/list-suppliers-query.dto.js";
import { ListSupplierContactsQueryDto } from "./dto/list-supplier-contacts-query.dto.js";

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CatalogCacheService,
  ) {}

  async create(dto: CreateSupplierDto) {
    if (
      (dto.contacts ?? []).filter((contact) => contact.isPrimary).length > 1
    ) {
      throw new BadRequestException(
        "A supplier can have only one primary contact",
      );
    }

    return this.prisma.supplier.create({
      data: {
        name: dto.name.trim(),
        contacts: dto.contacts?.length
          ? {
              create: dto.contacts.map((contact) => ({
                name: contact.name,
                email: contact.email ?? null,
                phone: contact.phone ?? null,
                jobTitle: contact.jobTitle ?? null,
                isPrimary: contact.isPrimary ?? false,
              })),
            }
          : undefined,
      },
      include: {
        contacts: {
          orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
        },
      },
    });
  }

  async findAll(query: ListSuppliersQueryDto) {
    const window = getPaginationWindow(query);
    const sortBy = query.sortBy ?? "name";
    const search = query.search?.trim();
    const where: Prisma.SupplierWhereInput = {
      isActive: query.isActive,
      name: search ? { contains: search, mode: "insensitive" } : undefined,
    };
    const orderBy: Prisma.SupplierOrderByWithRelationInput[] = [
      sortBy === "updatedAt"
        ? { updatedAt: window.sortOrder }
        : sortBy === "createdAt"
          ? { createdAt: window.sortOrder }
          : { name: window.sortOrder },
      { id: "asc" },
    ];

    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.supplier.findMany({
        where,
        skip: window.skip,
        take: window.take,
        orderBy,
        include: {
          contacts: {
            where: { isActive: true },
            orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
          },
        },
      }),
      this.prisma.supplier.count({ where }),
    ]);

    return toPaginatedResult(data, totalItems, window, sortBy);
  }

  async findOne(id: bigint) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        contacts: {
          where: { isActive: true },
          orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
        },
      },
    });

    if (!supplier) {
      throw new NotFoundException("Supplier not found");
    }

    return supplier;
  }

  async update(id: bigint, dto: UpdateSupplierDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        "At least one supplier field must be provided",
      );
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${id} FOR UPDATE`;
      const supplier = await transaction.supplier.findUnique({ where: { id } });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }

      return transaction.supplier.update({
        where: { id },
        data: { name: dto.name?.trim() },
        include: {
          contacts: {
            where: { isActive: true },
            orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
          },
        },
      });
    });
    await this.cache?.invalidate();
    return updated;
  }

  async deactivate(id: bigint) {
    const deactivated = await this.prisma.$transaction(async (transaction) => {
      // Use the same parent-row lock as offer/contact writes so no new
      // dependent record can be created concurrently with deactivation.
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${id} FOR UPDATE`;
      const supplier = await transaction.supplier.findUnique({ where: { id } });
      if (!supplier) {
        throw new NotFoundException("Supplier not found");
      }

      if (!supplier.isActive) {
        return transaction.supplier.findUnique({
          where: { id },
          include: {
            contacts: {
              where: { isActive: true },
              orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
            },
          },
        });
      }

      return transaction.supplier.update({
        where: { id },
        data: { isActive: false },
        include: {
          contacts: {
            where: { isActive: true },
            orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
          },
        },
      });
    });
    await this.cache?.invalidate();
    return deactivated;
  }

  async findContacts(supplierId: bigint, query: ListSupplierContactsQueryDto) {
    await this.ensureSupplierExists(supplierId);
    const window = getPaginationWindow(query);
    const search = query.search?.trim();
    const where: Prisma.SupplierContactWhereInput = {
      supplierId,
      isActive: query.isActive,
      OR: search
        ? [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
            { phone: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };

    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.supplierContact.findMany({
        where,
        skip: window.skip,
        take: window.take,
        orderBy: [
          { isPrimary: "desc" },
          { name: window.sortOrder },
          { id: "asc" },
        ],
      }),
      this.prisma.supplierContact.count({ where }),
    ]);

    return toPaginatedResult(data, totalItems, window, "isPrimary,name");
  }

  async createContact(supplierId: bigint, dto: CreateSupplierContactDto) {
    return this.prisma.$transaction(async (transaction) => {
      // Lock the supplier row so concurrent primary-contact changes serialize.
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE`;
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { isActive: true },
      });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }

      if (dto.isPrimary) {
        await transaction.supplierContact.updateMany({
          where: { supplierId, isPrimary: true, isActive: true },
          data: { isPrimary: false },
        });
      }

      return transaction.supplierContact.create({
        data: {
          supplierId,
          name: dto.name,
          email: dto.email ?? null,
          phone: dto.phone ?? null,
          jobTitle: dto.jobTitle ?? null,
          isPrimary: dto.isPrimary ?? false,
        },
      });
    });
  }

  async updateContact(
    supplierId: bigint,
    contactId: bigint,
    dto: UpdateSupplierContactDto,
  ) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        "At least one contact field must be provided",
      );
    }

    return this.prisma.$transaction(async (transaction) => {
      // Share the same lock used by contact creation before changing the primary.
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE`;
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { isActive: true },
      });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }

      const contact = await transaction.supplierContact.findFirst({
        where: { id: contactId, supplierId, isActive: true },
      });
      if (!contact) {
        throw new NotFoundException("Active supplier contact not found");
      }

      if (dto.isPrimary === true) {
        await transaction.supplierContact.updateMany({
          where: {
            supplierId,
            isActive: true,
            isPrimary: true,
            id: { not: contactId },
          },
          data: { isPrimary: false },
        });
      }

      return transaction.supplierContact.update({
        where: { id: contactId },
        data: {
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          jobTitle: dto.jobTitle,
          isPrimary: dto.isPrimary,
        },
      });
    });
  }

  async deactivateContact(supplierId: bigint, contactId: bigint) {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE`;
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { id: true },
      });
      if (!supplier) {
        throw new NotFoundException("Supplier not found");
      }

      const contact = await transaction.supplierContact.findFirst({
        where: { id: contactId, supplierId },
      });
      if (!contact) {
        throw new NotFoundException("Supplier contact not found");
      }

      if (!contact.isActive) {
        return contact;
      }

      return transaction.supplierContact.update({
        where: { id: contactId },
        data: { isActive: false, isPrimary: false },
      });
    });
  }

  private async ensureSupplierExists(id: bigint): Promise<void> {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!supplier) {
      throw new NotFoundException("Supplier not found");
    }
  }
}
