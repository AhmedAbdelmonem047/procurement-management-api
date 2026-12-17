import { Body, Controller, Get, Headers, Param, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import {
  CurrentUser,
  Permissions,
} from "../../common/authorization/authorization.decorators.js";
import { ResourcePermissions } from "../../common/authorization/authorization.constants.js";
import type { AuthenticatedPrincipal } from "../../common/authorization/authorization.types.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { CreateGoodsReceiptDto } from "./dto/create-goods-receipt.dto.js";
import { GoodsReceiptsService } from "./goods-receipts.service.js";

@ApiTags("Goods Receipts")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller()
export class GoodsReceiptsController {
  constructor(private readonly goodsReceiptsService: GoodsReceiptsService) {}

  @Post("purchase-orders/:purchaseOrderId/goods-receipts")
  @Permissions(
    ResourcePermissions.goodsReceipts.create,
    ResourcePermissions.goodsReceipts.post,
  )
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description:
      "Client-generated key scoped to this receiver and purchase order. Reuse the key only for an identical request payload.",
    schema: { type: "string", maxLength: 255 },
  })
  @ApiCreatedResponse({
    description:
      "The goods receipt was posted. Inventory and purchase-order state were updated in the same transaction.",
    schema: {
      example: {
        id: "41",
        purchaseOrderId: "77",
        receivedBy: "51",
        supplierDeliveryReference: "DELIVERY-2026-0041",
        status: "posted",
        receivedAt: "2026-12-17T10:30:00.000Z",
        postedAt: "2026-12-17T10:31:00.000Z",
        notes: null,
        items: [
          {
            id: "91",
            productId: "12",
            quantityAccepted: 18,
            quantityRejected: 2,
            notes: null,
            product: {
              id: "12",
              sku: "PAPER-A4-80G",
              name: "A4 Copy Paper 80gsm",
            },
          },
        ],
      },
    },
  })
  @ApiBadRequestResponse({
    description:
      "The idempotency key, receipt payload, or order-item reference is invalid.",
  })
  @ApiConflictResponse({
    description:
      "The order is not receivable, the quantity exceeds the remaining permitted quantity, or the key was reused with a different payload.",
  })
  @ApiNotFoundResponse({
    description: "The purchase order or receiver does not exist.",
  })
  submit(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
    @Body() dto: CreateGoodsReceiptDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CurrentUser() actor: AuthenticatedPrincipal,
  ) {
    return this.goodsReceiptsService.submit(
      purchaseOrderId,
      dto,
      BigInt(actor.id),
      idempotencyKey,
    );
  }

  @Get("purchase-orders/:purchaseOrderId/goods-receipts")
  @Permissions(ResourcePermissions.goodsReceipts.read)
  @ApiOkResponse({
    description: "Goods receipts posted against the purchase order.",
  })
  @ApiNotFoundResponse({ description: "The purchase order does not exist." })
  findForPurchaseOrder(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
  ) {
    return this.goodsReceiptsService.findForPurchaseOrder(purchaseOrderId);
  }

  @Get("goods-receipts/:goodsReceiptId")
  @Permissions(ResourcePermissions.goodsReceipts.read)
  @ApiOkResponse({ description: "The goods receipt header and its items." })
  @ApiNotFoundResponse({ description: "The goods receipt does not exist." })
  findOne(@Param("goodsReceiptId", ParseBigIntPipe) goodsReceiptId: bigint) {
    return this.goodsReceiptsService.findOne(goodsReceiptId);
  }
}
