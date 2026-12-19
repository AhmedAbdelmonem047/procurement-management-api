import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { CreateRequisitionDto } from "./dto/create-requisition.dto.js";
import { CreateRequisitionItemDto } from "./dto/create-requisition-item.dto.js";
import { UpdateRequisitionItemDto } from "./dto/update-requisition-item.dto.js";
import { assertAllowedRequisitionStatusTransition } from "./status-transitions.js";
import {
  getPaginationWindow,
  toPaginatedResult,
} from "../../common/utils/pagination.js";
import { ListRequisitionsQueryDto } from "./dto/list-requisitions-query.dto.js";

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_REQUISITION_ITEMS = 100;
const EDITABLE_STATUS = "draft";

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

type RequisitionTransaction = Prisma.TransactionClient;
type RequisitionLineInput = { productId: bigint; quantity: number };

@Injectable()
export class RequisitionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates an empty draft owned by the authenticated requester.
   * The requester ID must come from the authenticated principal, not the body.
   */
  async createDraft(requesterId: bigint) {
    this.validatePositiveBigInt(requesterId, "Requester ID");

    return this.prisma.$transaction(async (transaction) => {
      await this.lockAndVerifyActiveRequester(transaction, requesterId);

      return transaction.purchaseRequisition.create({
        data: { requesterId },
        include: requisitionInclude,
      });
    });
  }

  /**
   * Creates a requisition header and all its initial lines atomically.
   * Creates the draft requisition and its initial lines in one transaction. The database
   * supplies the initial "draft" status.
   */
  async create(requesterId: bigint, dto: CreateRequisitionDto) {
    const items = this.validateCreateInput(requesterId, dto);
    const uniqueProductIds = [...new Set(items.map((item) => item.productId))];

    return this.prisma.$transaction(async (transaction) => {
      await this.lockAndVerifyActiveRequester(transaction, requesterId);
      await this.lockAndVerifyActiveProducts(transaction, uniqueProductIds);

      return transaction.purchaseRequisition.create({
        data: {
          requesterId,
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

  /** Adds one unique product line to a requisition that is still a draft. */
  async addItem(
    requisitionId: bigint,
    requesterId: bigint,
    dto: CreateRequisitionItemDto,
  ) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(requesterId, "Requester ID");
    const item = this.validateItemInput(dto);

    return this.prisma.$transaction(async (transaction) => {
      const requisition = await this.lockOwnedRequisition(
        transaction,
        requisitionId,
        requesterId,
      );
      this.assertDraft(requisition.status);

      const itemCount = await transaction.purchaseRequisitionItem.count({
        where: { purchaseRequisitionId: requisitionId },
      });
      if (itemCount >= MAX_REQUISITION_ITEMS) {
        throw new BadRequestException(
          `A requisition cannot contain more than ${MAX_REQUISITION_ITEMS} items`,
        );
      }

      await this.lockAndVerifyActiveProducts(transaction, [item.productId]);

      const existingItem = await transaction.purchaseRequisitionItem.findFirst({
        where: {
          purchaseRequisitionId: requisitionId,
          productId: item.productId,
        },
        select: { id: true },
      });
      if (existingItem) {
        throw new ConflictException(
          "This product already exists in the requisition",
        );
      }

      await transaction.purchaseRequisitionItem.create({
        data: {
          purchaseRequisitionId: requisitionId,
          productId: item.productId,
          quantity: item.quantity,
        },
      });

      return transaction.purchaseRequisition.findUniqueOrThrow({
        where: { id: requisitionId },
        include: requisitionInclude,
      });
    });
  }

  /** Updates the quantity of an existing line on an owned draft. */
  async updateItem(
    requisitionId: bigint,
    itemId: bigint,
    requesterId: bigint,
    dto: UpdateRequisitionItemDto,
  ) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(itemId, "Requisition item ID");
    this.validatePositiveBigInt(requesterId, "Requester ID");
    const quantity = this.validateQuantityInput(dto?.quantity);

    return this.prisma.$transaction(async (transaction) => {
      const requisition = await this.lockOwnedRequisition(
        transaction,
        requisitionId,
        requesterId,
      );
      this.assertDraft(requisition.status);

      const item = await transaction.purchaseRequisitionItem.findFirst({
        where: {
          id: itemId,
          purchaseRequisitionId: requisitionId,
        },
        select: { id: true, productId: true },
      });
      if (!item) {
        throw new NotFoundException("Requisition item not found");
      }
      await this.lockAndVerifyActiveProducts(transaction, [item.productId]);

      await transaction.purchaseRequisitionItem.update({
        where: { id: itemId },
        data: { quantity },
      });

      return transaction.purchaseRequisition.findUniqueOrThrow({
        where: { id: requisitionId },
        include: requisitionInclude,
      });
    });
  }

  /** Removes one line from an owned draft. A draft may temporarily be empty. */
  async removeItem(requisitionId: bigint, itemId: bigint, requesterId: bigint) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(itemId, "Requisition item ID");
    this.validatePositiveBigInt(requesterId, "Requester ID");

    return this.prisma.$transaction(async (transaction) => {
      const requisition = await this.lockOwnedRequisition(
        transaction,
        requisitionId,
        requesterId,
      );
      this.assertDraft(requisition.status);

      const item = await transaction.purchaseRequisitionItem.findFirst({
        where: {
          id: itemId,
          purchaseRequisitionId: requisitionId,
        },
        select: { id: true },
      });
      if (!item) {
        throw new NotFoundException("Requisition item not found");
      }

      await transaction.purchaseRequisitionItem.delete({
        where: { id: itemId },
      });

      return transaction.purchaseRequisition.findUniqueOrThrow({
        where: { id: requisitionId },
        include: requisitionInclude,
      });
    });
  }

  /**
   * Submits an owned draft. Empty drafts cannot be submitted, and every line's
   * product must still exist and be active when the status transition commits.
   */
  async submit(requisitionId: bigint, requesterId: bigint) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(requesterId, "Requester ID");

    return this.prisma.$transaction(async (transaction) => {
      const requisition = await this.lockOwnedRequisition(
        transaction,
        requisitionId,
        requesterId,
      );
      this.assertDraft(requisition.status);
      assertAllowedRequisitionStatusTransition(requisition.status, "submitted");

      const items = await transaction.purchaseRequisitionItem.findMany({
        where: { purchaseRequisitionId: requisitionId },
        select: { productId: true },
        orderBy: { productId: "asc" },
      });
      if (items.length === 0) {
        throw new BadRequestException(
          "A requisition must contain at least one item before submission",
        );
      }

      const productIds = items.map((item) => item.productId);
      await this.lockAndVerifyActiveProducts(transaction, productIds);

      const update = await transaction.purchaseRequisition.updateMany({
        where: {
          id: requisitionId,
          requesterId,
          status: requisition.status,
        },
        data: { status: "submitted" },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          "The requisition changed before it could be submitted",
        );
      }

      await transaction.auditLog.create({
        data: {
          actorId: requesterId,
          action: "purchase_requisition.submitted",
          entityType: "purchase_requisition",
          entityId: requisitionId.toString(),
          oldValues: { status: requisition.status },
          newValues: { status: "submitted" },
          metadata: { itemCount: items.length },
        },
      });

      return transaction.purchaseRequisition.findUniqueOrThrow({
        where: { id: requisitionId },
        include: requisitionInclude,
      });
    });
  }

  /** Approves a submitted requisition and appends an audit event atomically. */
  async approve(requisitionId: bigint, approverId: bigint) {
    return this.decide(requisitionId, approverId, "approved");
  }

  /** Rejects a submitted requisition and appends an audit event atomically. */
  async reject(requisitionId: bigint, approverId: bigint) {
    return this.decide(requisitionId, approverId, "rejected");
  }

  /**
   * Serializes approval decisions on the requisition row. The status update
   * and audit record commit together; the full response is loaded after commit
   * to avoid relation loading on the interactive transaction connection.
   */
  private async decide(
    requisitionId: bigint,
    approverId: bigint,
    decision: "approved" | "rejected",
  ) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(approverId, "Approver ID");

    await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT id
        FROM purchase_requisitions
        WHERE id = ${requisitionId}
        FOR UPDATE
      `;

      const requisition = await transaction.purchaseRequisition.findUnique({
        where: { id: requisitionId },
        select: { id: true, requesterId: true, status: true },
      });
      if (!requisition) {
        throw new NotFoundException("Purchase requisition not found");
      }

      assertAllowedRequisitionStatusTransition(requisition.status, decision);
      await this.assertActiveApprover(transaction, approverId);

      if (requisition.requesterId === approverId) {
        throw new ForbiddenException(
          "A requester cannot approve or reject their own requisition",
        );
      }

      const update = await transaction.purchaseRequisition.updateMany({
        where: { id: requisitionId, status: requisition.status },
        data: { status: decision },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          "The requisition changed while the decision was being processed",
        );
      }

      await transaction.auditLog.create({
        data: {
          actorId: approverId,
          action: `purchase_requisition.${decision}`,
          entityType: "purchase_requisition",
          entityId: requisitionId.toString(),
          oldValues: { status: requisition.status },
          newValues: { status: decision },
          metadata: { requesterId: requisition.requesterId.toString() },
        },
      });
    });

    return this.findOne(requisitionId);
  }

  /**
   * The requester may cancel a draft or a submitted requisition. Approved,
   * rejected, and already-cancelled requisitions are no longer cancellable.
   */
  async cancel(requisitionId: bigint, requesterId: bigint) {
    this.validatePositiveBigInt(requisitionId, "Requisition ID");
    this.validatePositiveBigInt(requesterId, "Requester ID");

    return this.prisma.$transaction(async (transaction) => {
      const requisition = await this.lockOwnedRequisition(
        transaction,
        requisitionId,
        requesterId,
      );
      assertAllowedRequisitionStatusTransition(requisition.status, "cancelled");

      const update = await transaction.purchaseRequisition.updateMany({
        where: {
          id: requisitionId,
          requesterId,
          status: requisition.status,
        },
        data: { status: "cancelled" },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          "The requisition changed before it could be cancelled",
        );
      }

      await transaction.auditLog.create({
        data: {
          actorId: requesterId,
          action: "purchase_requisition.cancelled",
          entityType: "purchase_requisition",
          entityId: requisitionId.toString(),
          oldValues: { status: requisition.status },
          newValues: { status: "cancelled" },
        },
      });

      return transaction.purchaseRequisition.findUniqueOrThrow({
        where: { id: requisitionId },
        include: requisitionInclude,
      });
    });
  }

  /**
   * Returns a paginated requisition list. Supplying requesterId enforces
   * row-level ownership for users who have read-own but not read-all access.
   */
  async findAll(query: ListRequisitionsQueryDto, requesterId?: bigint) {
    if (requesterId !== undefined) {
      this.validatePositiveBigInt(requesterId, "Requester ID");
    }

    const window = getPaginationWindow({
      ...query,
      sortOrder: query.sortOrder ?? "desc",
    });
    const sortBy = query.sortBy ?? "createdAt";
    const where: Prisma.PurchaseRequisitionWhereInput = {
      ...(requesterId === undefined ? {} : { requesterId }),
      ...(query.status === undefined ? {} : { status: query.status }),
    };
    const orderBy: Prisma.PurchaseRequisitionOrderByWithRelationInput[] = [
      {
        [sortBy]: window.sortOrder,
      } as Prisma.PurchaseRequisitionOrderByWithRelationInput,
    ];
    if (sortBy !== "id") {
      orderBy.push({ id: "desc" });
    }

    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.purchaseRequisition.findMany({
        where,
        include: requisitionInclude,
        orderBy,
        skip: window.skip,
        take: window.take,
      }),
      this.prisma.purchaseRequisition.count({ where }),
    ]);

    return toPaginatedResult(rows, totalItems, window, sortBy);
  }

  /**
   * Loads a requisition and its lines. Supplying requesterId enforces owner
   * scoping for callers with only the requisitions.read.own permission.
   */
  async findOne(id: bigint, requesterId?: bigint) {
    this.validatePositiveBigInt(id, "Requisition ID");
    if (requesterId !== undefined) {
      this.validatePositiveBigInt(requesterId, "Requester ID");
    }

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

  private async assertActiveApprover(
    transaction: RequisitionTransaction,
    approverId: bigint,
  ): Promise<void> {
    const approver = await transaction.user.findUnique({
      where: { id: approverId },
      select: { id: true, isActive: true },
    });
    if (!approver || !approver.isActive) {
      throw new NotFoundException("Active approver not found");
    }
  }

  private async lockAndVerifyActiveRequester(
    transaction: RequisitionTransaction,
    requesterId: bigint,
  ): Promise<void> {
    // Serialize with account deactivation/update operations before creating a
    // requisition against the requester.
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
  }

  private async lockOwnedRequisition(
    transaction: RequisitionTransaction,
    requisitionId: bigint,
    requesterId: bigint,
  ) {
    // The parent-row lock serializes add/update/remove/submit/cancel operations
    // for the same requisition and prevents edits racing a state transition.
    await transaction.$queryRaw`
      SELECT id
      FROM purchase_requisitions
      WHERE id = ${requisitionId} AND requester_id = ${requesterId}
      FOR UPDATE
    `;

    const requisition = await transaction.purchaseRequisition.findFirst({
      where: { id: requisitionId, requesterId },
      select: { id: true, status: true },
    });
    if (!requisition) {
      throw new NotFoundException("Purchase requisition not found");
    }

    return requisition;
  }

  private assertDraft(status: string): void {
    if (status !== EDITABLE_STATUS) {
      throw new ConflictException(
        `Only draft requisitions can be edited or submitted (current status: '${status}')`,
      );
    }
  }

  private async lockAndVerifyActiveProducts(
    transaction: RequisitionTransaction,
    productIds: bigint[],
  ): Promise<void> {
    const uniqueProductIds = [...new Set(productIds)];
    // Lock in a stable order so concurrent catalogue archive operations and
    // multi-product requisitions do not acquire product locks inconsistently.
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
  }

  private validateCreateInput(
    requesterId: bigint,
    dto: CreateRequisitionDto,
  ): RequisitionLineInput[] {
    this.validatePositiveBigInt(requesterId, "Requester ID");

    if (
      !Array.isArray(dto.items) ||
      dto.items.length < 1 ||
      dto.items.length > MAX_REQUISITION_ITEMS
    ) {
      throw new BadRequestException(
        `A requisition must contain between 1 and ${MAX_REQUISITION_ITEMS} items`,
      );
    }

    const items = dto.items.map((item) => this.validateItemInput(item));
    const productIds = new Set(items.map((item) => item.productId));
    if (productIds.size !== items.length) {
      throw new BadRequestException(
        "Each product may appear only once in a requisition",
      );
    }

    return items;
  }

  private validateItemInput(
    dto: CreateRequisitionItemDto,
  ): RequisitionLineInput {
    if (
      !dto ||
      typeof dto !== "object" ||
      typeof dto.productId !== "string" ||
      !/^[1-9]\d{0,18}$/.test(dto.productId)
    ) {
      throw new BadRequestException(
        "Product ID must be a positive 64-bit integer represented as a string",
      );
    }

    const productId = BigInt(dto.productId);
    this.validatePositiveBigInt(productId, "Product ID");

    if (
      !Number.isInteger(dto.quantity) ||
      dto.quantity < 1 ||
      dto.quantity > POSTGRES_INTEGER_MAX
    ) {
      throw new BadRequestException(
        "Requested quantity must be a positive 32-bit integer",
      );
    }

    return { productId, quantity: dto.quantity };
  }

  private validateQuantityInput(quantity: number | undefined): number {
    if (
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > POSTGRES_INTEGER_MAX
    ) {
      throw new BadRequestException(
        "Requested quantity must be a positive 32-bit integer",
      );
    }

    return quantity;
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
