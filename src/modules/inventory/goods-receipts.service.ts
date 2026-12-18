import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { CreateGoodsReceiptDto } from "./dto/create-goods-receipt.dto.js";
import { CreateGoodsReceiptItemDto } from "./dto/create-goods-receipt-item.dto.js";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_GOODS_RECEIPT_ITEMS = 100;
const GOODS_RECEIPT_OPERATION = "goods_receipt.submit";

const goodsReceiptInclude = {
  purchaseOrder: {
    select: {
      id: true,
      status: true,
      supplier: { select: { id: true, name: true } },
    },
  },
  receiver: { select: { id: true, email: true } },
  items: {
    orderBy: { id: "asc" },
    include: {
      product: { select: { id: true, sku: true, name: true } },
      purchaseOrderItem: { select: { quantity: true } },
    },
  },
} satisfies Prisma.GoodsReceiptInclude;

// Used only while posting a receipt inside an interactive transaction. The
// response body needs item/product details, but not the purchase-order,
// receiver, or purchase-order-item relations. Keeping this include tree lean
// avoids Prisma 7 relation-load fan-out on the transaction's pinned pg client.
const goodsReceiptCreateInclude = {
  items: {
    orderBy: { id: "asc" },
    include: {
      product: { select: { id: true, sku: true, name: true } },
    },
  },
} satisfies Prisma.GoodsReceiptInclude;

type InventoryTransaction = Prisma.TransactionClient;
type ReceiptLineInput = {
  productId: bigint;
  quantityAccepted: number;
  quantityRejected: number;
  notes: string | null;
};
type PurchaseOrderLine = { productId: bigint; quantity: number };
type IdempotencyClaim =
  | { recordId: bigint; replay: false }
  | { recordId: bigint; replay: true; responseBody: Record<string, unknown> };

@Injectable()
export class GoodsReceiptsService {
  private readonly overReceiptTolerancePercent: number;
  private readonly idempotencyTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.overReceiptTolerancePercent =
      configService.get<number>(
        "GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT",
      ) ?? 0;
    this.idempotencyTtlSeconds =
      configService.get<number>("IDEMPOTENCY_KEY_TTL_SECONDS") ?? 86_400;
  }

  /**
   * Posts a receipt in one PostgreSQL transaction. The receipt header/items,
   * inventory movements/balances, PO lifecycle update, audit entry and the
   * completed idempotency response commit or roll back together.
   */
  async submit(
    purchaseOrderId: bigint,
    dto: CreateGoodsReceiptDto,
    actorId: bigint,
    rawIdempotencyKey: string | undefined,
  ) {
    this.validatePositiveBigInt(purchaseOrderId, "Purchase order ID");
    this.validatePositiveBigInt(actorId, "Receiver ID");
    const idempotencyKey = this.validateIdempotencyKey(rawIdempotencyKey);
    const items = this.validateItems(dto?.items);
    const receivedAt = this.parseReceivedAt(dto?.receivedAt);
    const supplierDeliveryReference = this.optionalTrimmed(
      dto?.supplierDeliveryReference,
      "Supplier delivery reference",
    );
    const notes = this.optionalTrimmed(dto?.notes, "Receipt notes");
    const operation = `${GOODS_RECEIPT_OPERATION}:${purchaseOrderId}:${actorId}`;
    const requestHash = this.fingerprint({
      purchaseOrderId: purchaseOrderId.toString(),
      actorId: actorId.toString(),
      supplierDeliveryReference,
      receivedAt: receivedAt?.toISOString() ?? null,
      notes,
      items: [...items]
        .sort((left, right) => (left.productId < right.productId ? -1 : 1))
        .map((item) => ({
          productId: item.productId.toString(),
          quantityAccepted: item.quantityAccepted,
          quantityRejected: item.quantityRejected,
          notes: item.notes,
        })),
    });

    return this.prisma.$transaction(async (transaction) => {
      const now = new Date();
      const idempotencyClaim = await this.claimIdempotencyKey(
        transaction,
        operation,
        idempotencyKey,
        requestHash,
        now,
      );
      if (idempotencyClaim.replay) {
        return idempotencyClaim.responseBody;
      }

      const actor = await transaction.user.findUnique({
        where: { id: actorId },
        select: { id: true, isActive: true },
      });
      if (!actor || !actor.isActive) {
        throw new NotFoundException("Active receiver not found");
      }

      await this.lockPurchaseOrder(transaction, purchaseOrderId);
      const order = await transaction.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        select: {
          id: true,
          status: true,
          items: { select: { productId: true, quantity: true } },
        },
      });
      if (!order) {
        throw new NotFoundException("Purchase order not found");
      }
      const receivableStatuses = ["approved", "issued", "partially_received"];
      // A PO can be marked received once its ordered quantities are met. When
      // tolerance is configured, still allow later deliveries within the
      // remaining cumulative allowance without reopening the PO lifecycle.
      if (this.overReceiptTolerancePercent > 0) {
        receivableStatuses.push("received");
      }
      if (!receivableStatuses.includes(order.status)) {
        throw new ConflictException(
          "Goods can only be received against an approved, issued, partially received, or tolerance-eligible received purchase order",
        );
      }
      if (order.items.length === 0) {
        throw new ConflictException("The purchase order has no order items");
      }

      const orderLines = new Map<bigint, PurchaseOrderLine>(
        order.items.map((item): [bigint, PurchaseOrderLine] => [
          item.productId,
          item,
        ]),
      );
      const unknownProducts = items.filter(
        (item) => !orderLines.has(item.productId),
      );
      if (unknownProducts.length > 0) {
        throw new BadRequestException(
          "Every receipt item must reference a product on the selected purchase order",
        );
      }

      const previousReceiptItems = await transaction.goodsReceiptItem.findMany({
        where: {
          purchaseOrderId,
          goodsReceipt: { is: { status: "posted" } },
        },
        select: {
          productId: true,
          quantityAccepted: true,
          quantityRejected: true,
        },
      });
      const previouslyReceived = new Map<bigint, bigint>();
      for (const line of previousReceiptItems) {
        previouslyReceived.set(
          line.productId,
          (previouslyReceived.get(line.productId) ?? 0n) +
            BigInt(line.quantityAccepted) +
            BigInt(line.quantityRejected),
        );
      }

      const acceptedByProduct = new Map<bigint, bigint>();
      for (const line of items) {
        const orderLine = orderLines.get(line.productId);
        if (!orderLine) continue;

        const deliveredNow =
          BigInt(line.quantityAccepted) + BigInt(line.quantityRejected);
        const deliveredBefore = previouslyReceived.get(line.productId) ?? 0n;
        const orderedQuantity = BigInt(orderLine.quantity);
        const maximumReceivable =
          (orderedQuantity * BigInt(100 + this.overReceiptTolerancePercent)) /
          100n;

        if (deliveredBefore + deliveredNow > maximumReceivable) {
          const allowedPercent = this.overReceiptTolerancePercent;
          throw new ConflictException(
            `Received quantity for product ${line.productId} exceeds the ordered quantity${allowedPercent ? ` plus the ${allowedPercent}% over-receipt tolerance` : ""}`,
          );
        }
        acceptedByProduct.set(line.productId, BigInt(line.quantityAccepted));
      }

      const receivedAtValue = receivedAt ?? now;
      if (receivedAtValue > now) {
        throw new BadRequestException("Receipt time cannot be in the future");
      }
      const postedAt = new Date();

      // Product locks serialize receipts affecting the same stock balances,
      // including receipts against different purchase orders.
      for (const productId of [...acceptedByProduct.keys()].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        await transaction.$queryRaw`
          SELECT id FROM products WHERE id = ${productId} FOR UPDATE
        `;
      }

      const receipt = await transaction.goodsReceipt.create({
        data: {
          purchaseOrderId,
          receivedBy: actorId,
          supplierDeliveryReference,
          status: "posted",
          receivedAt: receivedAtValue,
          postedAt,
          notes,
          items: {
            create: items.map((item) => ({
              productId: item.productId,
              quantityAccepted: item.quantityAccepted,
              quantityRejected: item.quantityRejected,
              notes: item.notes,
            })),
          },
        },
        include: goodsReceiptCreateInclude,
      });

      const movementRows = receipt.items
        .filter((item) => item.quantityAccepted > 0)
        .map((item) => ({
          productId: item.productId,
          movementType: "receipt",
          quantityDelta: BigInt(item.quantityAccepted),
          goodsReceiptItemId: item.id,
          performedBy: actorId,
          referenceNote: supplierDeliveryReference
            ? `Goods receipt ${receipt.id}; delivery ${supplierDeliveryReference}`
            : `Goods receipt ${receipt.id}`,
        }));

      if (movementRows.length > 0) {
        await transaction.inventoryMovement.createMany({ data: movementRows });
      }

      for (const [productId, acceptedQuantity] of acceptedByProduct) {
        if (acceptedQuantity === 0n) continue;
        await transaction.$executeRaw`
          INSERT INTO inventory_balances (product_id, quantity_on_hand, updated_at)
          VALUES (${productId}, ${acceptedQuantity}, CURRENT_TIMESTAMP)
          ON CONFLICT (product_id)
          DO UPDATE SET
            quantity_on_hand = inventory_balances.quantity_on_hand + EXCLUDED.quantity_on_hand,
            updated_at = CURRENT_TIMESTAMP
        `;
      }

      const receivedAfterThisSubmission = new Map(previouslyReceived);
      for (const item of items) {
        receivedAfterThisSubmission.set(
          item.productId,
          (receivedAfterThisSubmission.get(item.productId) ?? 0n) +
            BigInt(item.quantityAccepted) +
            BigInt(item.quantityRejected),
        );
      }
      const orderFullyReceived = order.items.every(
        (orderItem) =>
          (receivedAfterThisSubmission.get(orderItem.productId) ?? 0n) >=
          BigInt(orderItem.quantity),
      );
      const nextOrderStatus = orderFullyReceived
        ? "received"
        : "partially_received";

      // The database transition trigger requires approved -> issued ->
      // partially_received/received. The first posted receipt performs those
      // transitions atomically when an approved order has not yet been issued.
      let currentOrderStatus = order.status;
      if (currentOrderStatus === "approved") {
        await this.updatePurchaseOrderStatus(
          transaction,
          purchaseOrderId,
          "approved",
          "issued",
          actorId,
        );
        currentOrderStatus = "issued";
      }
      if (currentOrderStatus !== nextOrderStatus) {
        await this.updatePurchaseOrderStatus(
          transaction,
          purchaseOrderId,
          currentOrderStatus,
          nextOrderStatus,
          actorId,
        );
      }

      await transaction.auditLog.create({
        data: {
          actorId,
          action: "goods_receipt.posted",
          entityType: "goods_receipt",
          entityId: receipt.id.toString(),
          newValues: {
            purchaseOrderId: purchaseOrderId.toString(),
            status: "posted",
            acceptedItemCount: movementRows.length,
            itemCount: receipt.items.length,
          },
        },
      });

      const responseBody = this.toResponseBody(receipt);
      await transaction.idempotencyRecord.update({
        where: { id: idempotencyClaim.recordId },
        data: {
          status: "completed",
          responseStatusCode: 201,
          responseBody: responseBody as Prisma.InputJsonObject,
          completedAt: new Date(),
        },
      });

      return responseBody;
    });
  }

  async findForPurchaseOrder(purchaseOrderId: bigint) {
    this.validatePositiveBigInt(purchaseOrderId, "Purchase order ID");
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException("Purchase order not found");

    return this.prisma.goodsReceipt.findMany({
      where: { purchaseOrderId },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      include: goodsReceiptInclude,
    });
  }

  async findOne(goodsReceiptId: bigint) {
    this.validatePositiveBigInt(goodsReceiptId, "Goods receipt ID");
    const receipt = await this.prisma.goodsReceipt.findUnique({
      where: { id: goodsReceiptId },
      include: goodsReceiptInclude,
    });
    if (!receipt) throw new NotFoundException("Goods receipt not found");
    return receipt;
  }

  private async claimIdempotencyKey(
    transaction: InventoryTransaction,
    operation: string,
    idempotencyKey: string,
    requestHash: string,
    now: Date,
  ): Promise<IdempotencyClaim> {
    const expiresAt = new Date(
      now.getTime() + this.idempotencyTtlSeconds * 1_000,
    );
    const inserted = await transaction.$queryRaw<Array<{ id: bigint }>>`
      INSERT INTO idempotency_records (
        operation,
        idempotency_key,
        request_hash,
        status,
        expires_at
      )
      VALUES (
        ${operation},
        ${idempotencyKey},
        ${requestHash},
        'processing',
        ${expiresAt}
      )
      ON CONFLICT (operation, idempotency_key) DO NOTHING
      RETURNING id
    `;

    if (inserted.length > 0) {
      return { recordId: inserted[0]!.id, replay: false };
    }

    await transaction.$queryRaw`
      SELECT id
      FROM idempotency_records
      WHERE operation = ${operation}
        AND idempotency_key = ${idempotencyKey}
      FOR UPDATE
    `;
    const existing = await transaction.idempotencyRecord.findUnique({
      where: {
        operation_idempotencyKey: { operation, idempotencyKey },
      },
    });
    if (!existing) {
      throw new ConflictException(
        "The idempotency record could not be acquired; retry the request",
      );
    }

    if (existing.expiresAt <= now) {
      await transaction.$executeRaw`
        UPDATE idempotency_records
        SET request_hash = ${requestHash},
            status = 'processing',
            response_status_code = NULL,
            response_body = NULL,
            created_at = ${now},
            completed_at = NULL,
            expires_at = ${expiresAt}
        WHERE id = ${existing.id}
      `;
      return { recordId: existing.id, replay: false };
    }

    if (existing.requestHash !== requestHash) {
      throw new ConflictException(
        "This Idempotency-Key was already used with a different receipt payload",
      );
    }
    if (existing.status === "completed" && existing.responseBody) {
      return {
        recordId: existing.id,
        replay: true,
        responseBody: existing.responseBody as Record<string, unknown>,
      };
    }

    throw new ConflictException(
      "A request with this Idempotency-Key is already being processed",
    );
  }

  private async lockPurchaseOrder(
    transaction: InventoryTransaction,
    purchaseOrderId: bigint,
  ): Promise<void> {
    await transaction.$queryRaw`
      SELECT id FROM purchase_orders WHERE id = ${purchaseOrderId} FOR UPDATE
    `;
  }

  private async updatePurchaseOrderStatus(
    transaction: InventoryTransaction,
    purchaseOrderId: bigint,
    currentStatus: string,
    nextStatus: string,
    actorId: bigint,
  ): Promise<void> {
    const updated = await transaction.purchaseOrder.updateMany({
      where: { id: purchaseOrderId, status: currentStatus },
      data: { status: nextStatus },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        "The purchase order changed while the receipt was being posted",
      );
    }

    await transaction.auditLog.create({
      data: {
        actorId,
        action: `purchase_order.${nextStatus}`,
        entityType: "purchase_order",
        entityId: purchaseOrderId.toString(),
        oldValues: { status: currentStatus },
        newValues: { status: nextStatus },
      },
    });
  }

  private toResponseBody(receipt: {
    id: bigint;
    purchaseOrderId: bigint;
    receivedBy: bigint;
    supplierDeliveryReference: string | null;
    status: string;
    receivedAt: Date;
    postedAt: Date | null;
    notes: string | null;
    items: Array<{
      id: bigint;
      productId: bigint;
      quantityAccepted: number;
      quantityRejected: number;
      notes: string | null;
      product: { id: bigint; sku: string; name: string };
    }>;
  }) {
    return {
      id: receipt.id.toString(),
      purchaseOrderId: receipt.purchaseOrderId.toString(),
      receivedBy: receipt.receivedBy.toString(),
      supplierDeliveryReference: receipt.supplierDeliveryReference,
      status: receipt.status,
      receivedAt: receipt.receivedAt.toISOString(),
      postedAt: receipt.postedAt?.toISOString() ?? null,
      notes: receipt.notes,
      items: receipt.items.map((item) => ({
        id: item.id.toString(),
        productId: item.productId.toString(),
        quantityAccepted: item.quantityAccepted,
        quantityRejected: item.quantityRejected,
        notes: item.notes,
        product: {
          id: item.product.id.toString(),
          sku: item.product.sku,
          name: item.product.name,
        },
      })),
    };
  }

  private validateItems(items: unknown): ReceiptLineInput[] {
    if (
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > MAX_GOODS_RECEIPT_ITEMS
    ) {
      throw new BadRequestException(
        `A goods receipt must contain between 1 and ${MAX_GOODS_RECEIPT_ITEMS} items`,
      );
    }

    const validated = items.map((item) => {
      if (!item || typeof item !== "object") {
        throw new BadRequestException(
          "Each goods-receipt item must be an object",
        );
      }
      const line = item as CreateGoodsReceiptItemDto;
      const productId = this.parsePositiveBigInt(line.productId, "Product ID");
      for (const [label, quantity] of [
        ["Accepted quantity", line.quantityAccepted],
        ["Rejected quantity", line.quantityRejected],
      ] as const) {
        if (
          typeof quantity !== "number" ||
          !Number.isInteger(quantity) ||
          quantity < 0 ||
          quantity > POSTGRES_INTEGER_MAX
        ) {
          throw new BadRequestException(
            `${label} must be a non-negative 32-bit integer`,
          );
        }
      }
      const deliveredQuantity = line.quantityAccepted + line.quantityRejected;
      if (deliveredQuantity < 1) {
        throw new BadRequestException(
          "Each receipt item must contain at least one accepted or rejected unit",
        );
      }
      // The database check constraint adds these PostgreSQL INTEGER columns.
      // Keep the sum in range as well, avoiding an integer-overflow error in SQL.
      if (deliveredQuantity > POSTGRES_INTEGER_MAX) {
        throw new BadRequestException(
          "The sum of accepted and rejected quantities must fit in a 32-bit integer",
        );
      }
      return {
        productId,
        quantityAccepted: line.quantityAccepted,
        quantityRejected: line.quantityRejected,
        notes: this.optionalTrimmed(line.notes, "Receipt item notes"),
      };
    });

    if (
      new Set(validated.map((line) => line.productId)).size !== validated.length
    ) {
      throw new BadRequestException(
        "Each purchase-order product may appear only once in a receipt",
      );
    }
    return validated;
  }

  private validateIdempotencyKey(value: unknown): string {
    if (typeof value !== "string" || !value.trim()) {
      throw new BadRequestException("The Idempotency-Key header is required");
    }
    const key = value.trim();
    if (key.length > 255) {
      throw new BadRequestException(
        "Idempotency-Key must not exceed 255 characters",
      );
    }
    return key;
  }

  private parseReceivedAt(value: unknown): Date | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "string") {
      throw new BadRequestException(
        "receivedAt must be a valid ISO date-time string",
      );
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(
        "receivedAt must be a valid ISO date-time string",
      );
    }
    return parsed;
  }

  private optionalTrimmed(value: unknown, label: string): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") {
      throw new BadRequestException(`${label} must be a string`);
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new BadRequestException(`${label} cannot be blank`);
    }
    return trimmed;
  }

  private parsePositiveBigInt(value: unknown, label: string): bigint {
    if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) {
      throw new BadRequestException(
        `${label} must be a positive integer string`,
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

  private fingerprint(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
}
