import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import {
  CurrentUser,
  Permissions,
} from "../../common/authorization/authorization.decorators.js";
import type { AuthenticatedPrincipal } from "../../common/authorization/authorization.types.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { CreatePurchaseOrderDto } from "./dto/create-purchase-order.dto.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";

@ApiTags("Purchase Orders")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller()
export class PurchaseOrdersController {
  constructor(private readonly purchaseOrdersService: PurchaseOrdersService) {}

  @Post("purchase-requisitions/:requisitionId/purchase-orders")
  @Permissions("purchase_orders.manage")
  @ApiCreatedResponse({
    description:
      "A draft purchase order created from an approved requisition. Server-calculated line and order totals are returned.",
  })
  @ApiBadRequestResponse({
    description: "The requisition, supplier, or order lines are invalid.",
  })
  @ApiConflictResponse({
    description:
      "The requested quantities exceed the remaining requisition quantities.",
  })
  @ApiNotFoundResponse({ description: "A referenced record was not found." })
  createFromApprovedRequisition(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @Body() dto: CreatePurchaseOrderDto,
  ) {
    return this.purchaseOrdersService.createFromApprovedRequisition(
      requisitionId,
      dto,
    );
  }

  @Post("purchase-orders/:purchaseOrderId/submit-for-approval")
  @Permissions("purchase_orders.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The purchase order entered the approval queue.",
  })
  @ApiConflictResponse({ description: "The purchase order is not a draft." })
  submitForApproval(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
    @CurrentUser() actor: AuthenticatedPrincipal,
  ) {
    return this.purchaseOrdersService.submitForApproval(
      purchaseOrderId,
      BigInt(actor.id),
    );
  }

  @Post("purchase-orders/:purchaseOrderId/approve")
  @Permissions("purchase_orders.approve")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The order was approved and the decision recorded.",
  })
  @ApiConflictResponse({
    description: "The purchase order is not awaiting approval.",
  })
  approve(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
    @CurrentUser() approver: AuthenticatedPrincipal,
  ) {
    return this.purchaseOrdersService.approve(
      purchaseOrderId,
      BigInt(approver.id),
    );
  }

  @Post("purchase-orders/:purchaseOrderId/reject")
  @Permissions("purchase_orders.approve")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The order was rejected and the decision recorded.",
  })
  @ApiConflictResponse({
    description: "The purchase order is not awaiting approval.",
  })
  reject(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
    @CurrentUser() approver: AuthenticatedPrincipal,
  ) {
    return this.purchaseOrdersService.reject(
      purchaseOrderId,
      BigInt(approver.id),
    );
  }

  @Post("purchase-orders/:purchaseOrderId/cancel")
  @Permissions("purchase_orders.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The purchase order was cancelled and audited.",
  })
  @ApiConflictResponse({
    description: "The purchase order cannot be cancelled in its current state.",
  })
  cancel(
    @Param("purchaseOrderId", ParseBigIntPipe) purchaseOrderId: bigint,
    @CurrentUser() actor: AuthenticatedPrincipal,
  ) {
    return this.purchaseOrdersService.cancel(purchaseOrderId, BigInt(actor.id));
  }
}
