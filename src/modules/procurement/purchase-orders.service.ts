import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { CreatePurchaseOrderDto } from "./dto/create-purchase-order.dto.js";
import { assertAllowedPurchaseOrderStatusTransition } from "./status-transitions.js";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_PURCHASE_ORDER_ITEMS = 100;
const NON_RESERVING_ORDER_STATUSES = ["rejected", "cancelled"];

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
        select: { supplierSku: true },
      },
      requisitionItem: {
        select: { id: true, quantity: true },
      },
    },
  },
  approvals: {
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    include: {
      approver: { select: { id: true, email: true } },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseOrderTransaction = Prisma.TransactionClient;
type PurchaseOrderLineInput = { productId: bigint; quantity: number };
type OrderForTotals = {
  items: Array<{
    quantity: number;
    unitPrice: Prisma.Decimal | string | number;
  }>;
};

@Injectable()
export class PurchaseOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a draft purchase order from an approved requisition. The caller
   * chooses the supplier and ordered quantities; product references must come
   * from the requisition, and prices always come from that supplier's offer.
   * Quantities already reserved by non-cancelled/non-rejected orders count
   * against the requisition's requested quantity.
   */
  async createFromApprovedRequisition(
    purchaseRequisitionId: bigint,
    dto: CreatePurchaseOrderDto,
    creatorId: bigint,
  ) {
    this.validatePositiveBigInt(
      purchaseRequisitionId,
      "Purchase requisition ID",
    );
    this.validatePositiveBigInt(creatorId, "Creator ID");
    const supplierId = this.parsePositiveBigInt(dto?.supplierId, "Supplier ID");
    const items = this.validateItems(dto?.items);
    const productIds = items.map((item) => item.productId);

    const createdId = await this.prisma.$transaction(async (transaction) => {
      await this.assertActiveActor(transaction, creatorId);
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
      if (requisition.status !== "approved") {
        throw new BadRequestException(
          "A purchase order can only be created from an approved requisition",
        );
      }
      if (requisition.items.length === 0) {
        throw new BadRequestException(
          "A purchase order cannot be created from an empty requisition",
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
          "Every purchase-order product must exist on the approved requisition",
        );
      }

      await this.lockAndVerifyActiveProducts(transaction, productIds);
      await this.lockSupplierProductOffers(transaction, supplierId, productIds);

      const offers = await transaction.supplierProduct.findMany({
        where: {
          supplierId,
          productId: { in: productIds },
        },
        select: { productId: true, unitPrice: true },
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

      // The requisition lock serializes this check across concurrent order
      // creation requests for the same requisition.
      const previouslyOrderedItems =
        await transaction.purchaseOrderItem.findMany({
          where: {
            purchaseRequisitionId,
            productId: { in: productIds },
            purchaseOrder: {
              is: { status: { notIn: NON_RESERVING_ORDER_STATUSES } },
            },
          },
          select: { productId: true, quantity: true },
        });
      const previouslyOrderedQuantities = new Map<bigint, bigint>();
      for (const item of previouslyOrderedItems) {
        previouslyOrderedQuantities.set(
          item.productId,
          (previouslyOrderedQuantities.get(item.productId) ?? 0n) +
            BigInt(item.quantity),
        );
      }

      for (const item of items) {
        const requestedQuantity = requisitionQuantities.get(item.productId);
        if (requestedQuantity === undefined) continue;
        const previouslyOrdered =
          previouslyOrderedQuantities.get(item.productId) ?? 0n;
        if (
          previouslyOrdered + BigInt(item.quantity) >
          BigInt(requestedQuantity)
        ) {
          throw new ConflictException(
            `Ordered quantity for product ${item.productId} would exceed the approved requisition quantity`,
          );
        }
      }

      const created = await transaction.purchaseOrder.create({
        data: {
          purchaseRequisition: { connect: { id: purchaseRequisitionId } },
          supplier: { connect: { id: supplierId } },
          createdBy: { connect: { id: creatorId } },
          items: {
            // Copy the header/source context into the immutable line. The
            // composite foreign keys keep it aligned with the order,
            // requisition item, and supplier offer.
            create: items.map((item) => {
              const offer = offersByProductId.get(item.productId);
              if (!offer) {
                throw new BadRequestException(
                  "The selected supplier does not offer a requested product",
                );
              }

              return {
                quantity: item.quantity,
                // These composite connects populate the line's immutable
                // purchaseRequisitionId, supplierId, and productId references.
                requisitionItem: {
                  connect: {
                    purchaseRequisitionId_productId: {
                      purchaseRequisitionId,
                      productId: item.productId,
                    },
                  },
                },
                supplierProduct: {
                  connect: {
                    supplierId_productId: {
                      supplierId,
                      productId: item.productId,
                    },
                  },
                },
                product: { connect: { id: item.productId } },
                // Price is an intentional historical snapshot on the PO line.
                unitPrice: offer.unitPrice,
              };
            }),
          },
        },
        // Keep the transactional write response scalar-only. Prisma 7's
        // PostgreSQL adapter can fan out relation includes concurrently on
        // the single connection pinned to an interactive transaction.
        select: { id: true },
      });

      await transaction.auditLog.create({
        data: {
          actorId: creatorId,
          action: "purchase_order.created",
          entityType: "purchase_order",
          entityId: created.id.toString(),
          newValues: {
            status: "draft",
            purchaseRequisitionId: purchaseRequisitionId.toString(),
            supplierId: supplierId.toString(),
            createdById: creatorId.toString(),
          },
        },
      });

      return created.id;
    });

    return this.findPurchaseOrderResponse(createdId);
  }

  /** Moves a draft order into the approval queue. */
  async submitForApproval(purchaseOrderId: bigint, actorId: bigint) {
    this.validatePositiveBigInt(purchaseOrderId, "Purchase order ID");
    this.validatePositiveBigInt(actorId, "Actor ID");

    await this.prisma.$transaction(async (transaction) => {
      const order = await this.lockPurchaseOrder(transaction, purchaseOrderId);
      assertAllowedPurchaseOrderStatusTransition(
        order.status,
        "pending_approval",
      );
      await this.assertActiveActor(transaction, actorId);

      const update = await transaction.purchaseOrder.updateMany({
        where: { id: purchaseOrderId, status: order.status },
        data: { status: "pending_approval" },
      });
      this.assertSingleTransition(update.count);

      await transaction.auditLog.create({
        data: {
          actorId,
          action: "purchase_order.submitted_for_approval",
          entityType: "purchase_order",
          entityId: purchaseOrderId.toString(),
          oldValues: { status: order.status },
          newValues: { status: "pending_approval" },
        },
      });
    });

    return this.findPurchaseOrderResponse(purchaseOrderId);
  }

  /** Records an approval decision and its authenticated approver atomically. */
  async approve(purchaseOrderId: bigint, approverId: bigint) {
    return this.decide(purchaseOrderId, approverId, "approved");
  }

  /** Records a rejection decision and its authenticated approver atomically. */
  async reject(purchaseOrderId: bigint, approverId: bigint) {
    return this.decide(purchaseOrderId, approverId, "rejected");
  }

  /** Cancels an order before issue and records the authenticated actor. */
  async cancel(purchaseOrderId: bigint, actorId: bigint) {
    this.validatePositiveBigInt(purchaseOrderId, "Purchase order ID");
    this.validatePositiveBigInt(actorId, "Actor ID");

    await this.prisma.$transaction(async (transaction) => {
      const order = await this.lockPurchaseOrder(transaction, purchaseOrderId);
      assertAllowedPurchaseOrderStatusTransition(order.status, "cancelled");
      await this.assertActiveActor(transaction, actorId);

      const update = await transaction.purchaseOrder.updateMany({
        where: { id: purchaseOrderId, status: order.status },
        data: { status: "cancelled" },
      });
      this.assertSingleTransition(update.count);

      await transaction.auditLog.create({
        data: {
          actorId,
          action: "purchase_order.cancelled",
          entityType: "purchase_order",
          entityId: purchaseOrderId.toString(),
          oldValues: { status: order.status },
          newValues: { status: "cancelled" },
        },
      });
    });

    return this.findPurchaseOrderResponse(purchaseOrderId);
  }

  private async decide(
    purchaseOrderId: bigint,
    approverId: bigint,
    decision: "approved" | "rejected",
  ) {
    this.validatePositiveBigInt(purchaseOrderId, "Purchase order ID");
    this.validatePositiveBigInt(approverId, "Approver ID");

    await this.prisma.$transaction(async (transaction) => {
      const order = await this.lockPurchaseOrder(transaction, purchaseOrderId);
      assertAllowedPurchaseOrderStatusTransition(order.status, decision);
      await this.assertActiveActor(transaction, approverId);

      if (decision === "approved" && order.createdById === approverId) {
        throw new ForbiddenException(
          "A purchase-order creator cannot approve their own order",
        );
      }

      const update = await transaction.purchaseOrder.updateMany({
        where: { id: purchaseOrderId, status: order.status },
        data: { status: decision },
      });
      this.assertSingleTransition(update.count);

      // Approval history is append-only: every successful decision inserts a
      // new event with the acting user and the database-generated timestamp.
      await transaction.approval.create({
        data: {
          purchaseOrderId,
          approverId,
          status: decision,
        },
      });

      await transaction.auditLog.create({
        data: {
          actorId: approverId,
          action: `purchase_order.${decision}`,
          entityType: "purchase_order",
          entityId: purchaseOrderId.toString(),
          oldValues: { status: order.status },
          newValues: { status: decision },
        },
      });
    });

    return this.findPurchaseOrderResponse(purchaseOrderId);
  }

  private async findPurchaseOrderResponse(purchaseOrderId: bigint) {
    // Relation hydration deliberately happens after the interactive
    // transaction has committed, using a pooled connection rather than the
    // transaction's single pinned PostgreSQL client.
    const order = await this.prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
      include: purchaseOrderInclude,
    });
    return this.withCalculatedTotals(order);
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

  private async lockPurchaseOrder(
    transaction: PurchaseOrderTransaction,
    purchaseOrderId: bigint,
  ): Promise<{ id: bigint; status: string; createdById: bigint | null }> {
    await transaction.$queryRaw`
      SELECT id FROM purchase_orders WHERE id = ${purchaseOrderId} FOR UPDATE
    `;
    const order = await transaction.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      select: { id: true, status: true, createdById: true },
    });
    if (!order) {
      throw new NotFoundException("Purchase order not found");
    }
    return order;
  }

  private async assertActiveActor(
    transaction: PurchaseOrderTransaction,
    actorId: bigint,
  ): Promise<void> {
    const actor = await transaction.user.findUnique({
      where: { id: actorId },
      select: { id: true, isActive: true },
    });
    if (!actor || !actor.isActive) {
      throw new NotFoundException("Active actor not found");
    }
  }

  private assertSingleTransition(updatedCount: number): void {
    if (updatedCount !== 1) {
      throw new ConflictException(
        "The purchase order changed while the operation was being processed",
      );
    }
  }

  private async lockSupplierProductOffers(
    transaction: PurchaseOrderTransaction,
    supplierId: bigint,
    productIds: bigint[],
  ): Promise<void> {
    // Lock offers in a stable order so a concurrent price/SKU update cannot
    // change the selected commercial terms while this order is being built.
    const uniqueProductIds = [...new Set(productIds)].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    for (const productId of uniqueProductIds) {
      await transaction.$queryRaw`
        SELECT supplier_id, product_id
        FROM supplier_products
        WHERE supplier_id = ${supplierId}
          AND product_id = ${productId}
        FOR UPDATE
      `;
    }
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

  private withCalculatedTotals<T extends OrderForTotals>(order: T) {
    let orderTotal = new Prisma.Decimal(0);
    const items = order.items.map((item) => {
      const lineTotal = new Prisma.Decimal(item.unitPrice.toString()).mul(
        item.quantity,
      );
      orderTotal = orderTotal.plus(lineTotal);
      return { ...item, lineTotal: lineTotal.toFixed(2) };
    });

    return {
      ...order,
      items,
      totalAmount: orderTotal.toFixed(2),
    };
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
