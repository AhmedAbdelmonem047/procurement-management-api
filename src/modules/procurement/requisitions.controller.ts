import { Controller, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
import { ResourcePermissions } from "../../common/authorization/authorization.constants.js";
import type { AuthenticatedPrincipal } from "../../common/authorization/authorization.types.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { RequisitionsService } from "./requisitions.service.js";

@ApiTags("Purchase Requisitions")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiBadRequestResponse({ description: "The requisition ID is invalid." })
@ApiForbiddenResponse({
  description:
    "The user lacks requisition approval permission or is deciding their own requisition.",
})
@Controller("purchase-requisitions")
export class RequisitionsController {
  constructor(private readonly requisitionsService: RequisitionsService) {}

  @Post(":requisitionId/approve")
  @Permissions(ResourcePermissions.requisitions.approve)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      "The submitted requisition was approved and the decision audited.",
  })
  @ApiConflictResponse({
    description: "Only submitted requisitions can be approved.",
  })
  @ApiNotFoundResponse({
    description: "The requisition or active approver was not found.",
  })
  approve(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @CurrentUser() approver: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.approve(requisitionId, BigInt(approver.id));
  }

  @Post(":requisitionId/reject")
  @Permissions(ResourcePermissions.requisitions.approve)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      "The submitted requisition was rejected and the decision audited.",
  })
  @ApiConflictResponse({
    description: "Only submitted requisitions can be rejected.",
  })
  @ApiNotFoundResponse({
    description: "The requisition or active approver was not found.",
  })
  reject(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @CurrentUser() approver: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.reject(requisitionId, BigInt(approver.id));
  }
}
