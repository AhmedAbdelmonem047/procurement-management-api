import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { CreatePurchaseOrderDto } from "./dto/create-purchase-order.dto.js";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_PURCHASE_ORDER_ITEMS = 100;
const SOURCE_REQUISITION_STATUSES = ["submitted", "approved"];

const purchaseOrderInclude = {
  supplier: { select: { id: true, name: true, isActive: true } },
  purchaseRequisition: { select: { id: true, status: true } },
  items: {
    orderBy: { id: "asc" },
    include: {
      product: {
        select: { id: true, sku: true, name: true, isActive: true },
      },
      supplierProduct: {
        select: { supplierSku: true, unitPrice: true },
      },
      requisitionItem: {
        select: { id: true, quantity: true },
      },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseOrderTransaction = Prisma.TransactionClient;
type PurchaseOrderLineInput = { productId: bigint; quantity: number };

@Injectable()
export class PurchaseOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a draft purchase order from a submitted/approved requisition.
   * Every line must exist on the requisition and have a supplier-specific
   * offer. Unit prices are copied from that offer, never trusted from the body.
   */
  async createDraft(
    purchaseRequisitionId: bigint,
    dto: CreatePurchaseOrderDto,
  ) {
    this.validatePositiveBigInt(
      purchaseRequisitionId,
      "Purchase requisition ID",
    );
    const supplierId = this.parsePositiveBigInt(dto?.supplierId, "Supplier ID");
    const items = this.validateItems(dto?.items);
    const productIds = items.map((item) => item.productId);

    return this.prisma.$transaction(async (transaction) => {
      await this.lockRequisition(transaction, purchaseRequisitionId);
      const requisition = await transaction.purchaseRequisition.findUnique({
        where: { id: purchaseRequisitionId },
        select: {
          id: true,
          status: true,
          items: { select: { productId: true, quantity: true } },
        },
      });
      if (!requisition) {
        throw new NotFoundException("Purchase requisition not found");
      }
      if (!SOURCE_REQUISITION_STATUSES.includes(requisition.status)) {
        throw new BadRequestException(
          "A purchase order can only be created from a submitted or approved requisition",
        );
      }

      await transaction.$queryRaw`
        SELECT id FROM suppliers WHERE id = ${supplierId} FOR UPDATE
      `;
      const supplier = await transaction.supplier.findUnique({
        where: { id: supplierId },
        select: { id: true, isActive: true },
      });
      if (!supplier || !supplier.isActive) {
        throw new NotFoundException("Active supplier not found");
      }

      const requisitionQuantities = new Map(
        requisition.items.map((item) => [item.productId, item.quantity]),
      );
      const notRequestedProducts = productIds.filter(
        (productId) => !requisitionQuantities.has(productId),
      );
      if (notRequestedProducts.length > 0) {
        throw new BadRequestException(
          "Every purchase-order product must exist on the source requisition",
        );
      }

      await this.lockAndVerifyActiveProducts(transaction, productIds);

      const offers = await transaction.supplierProduct.findMany({
        where: {
          supplierId,
          productId: { in: productIds },
        },
        select: { productId: true, unitPrice: true, supplierSku: true },
      });
      const offersByProductId = new Map(
        offers.map((offer) => [offer.productId, offer]),
      );
      const productsWithoutOffers = productIds.filter(
        (productId) => !offersByProductId.has(productId),
      );
      if (productsWithoutOffers.length > 0) {
        throw new BadRequestException(
          "The selected supplier does not offer one or more requested products",
        );
      }

      return transaction.purchaseOrder.create({
        data: {
          purchaseRequisitionId,
          supplierId,
          items: {
            // Prisma's unchecked nested input derives purchaseRequisitionId and
            // supplierId from the parent order's composite relationship keys.
            create: items.map((item) => {
              const offer = offersByProductId.get(item.productId);
              // The previous offer check guarantees this lookup succeeds.
              if (!offer) {
                throw new BadRequestException(
                  "The selected supplier does not offer a requested product",
                );
              }

              return {
                productId: item.productId,
                quantity: item.quantity,
                unitPrice: offer.unitPrice,
              };
            }),
          },
        },
        include: purchaseOrderInclude,
      });
    });
  }

  private async lockRequisition(
    transaction: PurchaseOrderTransaction,
    purchaseRequisitionId: bigint,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT id
      FROM purchase_requisitions
      WHERE id = ${purchaseRequisitionId}
      FOR UPDATE
    `;
  }

  private async lockAndVerifyActiveProducts(
    transaction: PurchaseOrderTransaction,
    productIds: bigint[],
  ): Promise<void> {
    const uniqueProductIds = [...new Set(productIds)];
    for (const productId of [...uniqueProductIds].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      await transaction.$queryRaw`
        SELECT id FROM products WHERE id = ${productId} FOR UPDATE
      `;
    }

    const products = await transaction.product.findMany({
      where: { id: { in: uniqueProductIds }, isActive: true },
      select: { id: true },
    });
    if (products.length !== uniqueProductIds.length) {
      throw new NotFoundException(
        "One or more requested products are missing or inactive",
      );
    }
  }

  private validateItems(items: unknown): PurchaseOrderLineInput[] {
    if (
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > MAX_PURCHASE_ORDER_ITEMS
    ) {
      throw new BadRequestException(
        `A purchase order must contain between 1 and ${MAX_PURCHASE_ORDER_ITEMS} items`,
      );
    }

    const validated = items.map((item) => {
      if (!item || typeof item !== "object") {
        throw new BadRequestException(
          "Each purchase-order item must be an object",
        );
      }
      const line = item as { productId?: unknown; quantity?: unknown };
      const productId = this.parsePositiveBigInt(line.productId, "Product ID");
      if (
        typeof line.quantity !== "number" ||
        !Number.isInteger(line.quantity) ||
        line.quantity < 1 ||
        line.quantity > POSTGRES_INTEGER_MAX
      ) {
        throw new BadRequestException(
          "Purchase quantity must be a positive 32-bit integer",
        );
      }
      return { productId, quantity: line.quantity };
    });

    const uniqueProductIds = new Set(validated.map((item) => item.productId));
    if (uniqueProductIds.size !== validated.length) {
      throw new BadRequestException(
        "Each product may appear only once in a purchase order",
      );
    }

    return validated;
  }

  private parsePositiveBigInt(value: unknown, label: string): bigint {
    if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) {
      throw new BadRequestException(
        `${label} must be a positive 64-bit integer represented as a string`,
      );
    }
    const parsed = BigInt(value);
    this.validatePositiveBigInt(parsed, label);
    return parsed;
  }

  private validatePositiveBigInt(value: bigint, label: string): void {
    if (
      typeof value !== "bigint" ||
      value <= 0n ||
      value > POSTGRES_BIGINT_MAX
    ) {
      throw new BadRequestException(`${label} is outside the supported range`);
    }
  }
}
