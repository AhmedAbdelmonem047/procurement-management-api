import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { CreateRequisitionDto } from "./dto/create-requisition.dto.js";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_REQUISITION_ITEMS = 100;

const requisitionInclude = {
  requester: {
    select: { id: true, email: true },
  },
  items: {
    orderBy: { id: "asc" },
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          isActive: true,
          category: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.PurchaseRequisitionInclude;

@Injectable()
export class RequisitionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates the requisition header and all its lines atomically.
   * The requester ID must come from the authenticated principal, not the body.
   */
  async create(requesterId: bigint, dto: CreateRequisitionDto) {
    this.validateCreateInput(requesterId, dto);

    const items = dto.items.map((item) => ({
      productId: BigInt(item.productId),
      quantity: item.quantity,
    }));
    const productIds = items.map((item) => item.productId);
    const uniqueProductIds = [...new Set(productIds)];

    return this.prisma.$transaction(async (transaction) => {
      // Serialize with account deactivation/update operations before creating
      // a requisition against the requester.
      await transaction.$queryRaw`
        SELECT id FROM users WHERE id = ${requesterId} FOR UPDATE
      `;
      const requester = await transaction.user.findUnique({
        where: { id: requesterId },
        select: { id: true, isActive: true },
      });
      if (!requester || !requester.isActive) {
        throw new NotFoundException("Active requester not found");
      }

      // Lock products in a stable order so concurrent archive/requisition
      // operations cannot race and so multi-product requests avoid lock-order
      // deadlocks.
      for (const productId of [...uniqueProductIds].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        await transaction.$queryRaw`
          SELECT id FROM products WHERE id = ${productId} FOR UPDATE
        `;
      }

      const products = await transaction.product.findMany({
        where: { id: { in: uniqueProductIds } },
        select: { id: true, isActive: true },
      });
      if (
        products.length !== uniqueProductIds.length ||
        products.some((product) => !product.isActive)
      ) {
        throw new NotFoundException(
          "One or more requested products are missing or inactive",
        );
      }

      return transaction.purchaseRequisition.create({
        data: {
          requesterId,
          // The database supplies the initial "draft" status.
          items: {
            create: items.map((item) => ({
              productId: item.productId,
              quantity: item.quantity,
            })),
          },
        },
        include: requisitionInclude,
      });
    });
  }

  /**
   * Loads a requisition and its lines. Supplying requesterId enforces owner
   * scoping for callers with only the requisitions.read.own permission.
   */
  async findOne(id: bigint, requesterId?: bigint) {
    const requisition = await this.prisma.purchaseRequisition.findFirst({
      where: {
        id,
        ...(requesterId === undefined ? {} : { requesterId }),
      },
      include: requisitionInclude,
    });

    if (!requisition) {
      throw new NotFoundException("Purchase requisition not found");
    }

    return requisition;
  }

  private validateCreateInput(
    requesterId: bigint,
    dto: CreateRequisitionDto,
  ): void {
    if (requesterId <= 0n || requesterId > POSTGRES_BIGINT_MAX) {
      throw new BadRequestException(
        "Requester ID is outside the supported range",
      );
    }

    if (
      !Array.isArray(dto.items) ||
      dto.items.length < 1 ||
      dto.items.length > MAX_REQUISITION_ITEMS
    ) {
      throw new BadRequestException(
        `A requisition must contain between 1 and ${MAX_REQUISITION_ITEMS} items`,
      );
    }

    const seenProductIds = new Set<string>();
    for (const item of dto.items) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.productId !== "string" ||
        !/^[1-9]\d{0,18}$/.test(item.productId) ||
        BigInt(item.productId) > POSTGRES_BIGINT_MAX
      ) {
        throw new BadRequestException(
          "Each product ID must be a positive 64-bit integer",
        );
      }

      if (seenProductIds.has(item.productId)) {
        throw new BadRequestException(
          "Each product may appear only once in a requisition",
        );
      }
      seenProductIds.add(item.productId);

      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > POSTGRES_INTEGER_MAX
      ) {
        throw new BadRequestException(
          "Each requested quantity must be a positive 32-bit integer",
        );
      }
    }
  }
}
