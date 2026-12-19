import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import {
  AnyPermissions,
  CurrentUser,
  Permissions,
} from "../../common/authorization/authorization.decorators.js";
import { ResourcePermissions } from "../../common/authorization/authorization.constants.js";
import type { AuthenticatedPrincipal } from "../../common/authorization/authorization.types.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { CreateRequisitionDto } from "./dto/create-requisition.dto.js";
import { CreateRequisitionItemDto } from "./dto/create-requisition-item.dto.js";
import { ListRequisitionsQueryDto } from "./dto/list-requisitions-query.dto.js";
import { UpdateRequisitionItemDto } from "./dto/update-requisition-item.dto.js";
import { RequisitionsService } from "./requisitions.service.js";

const requisitionReadPermissions = [
  ResourcePermissions.requisitions.readOwn,
  ResourcePermissions.requisitions.readAll,
];

@ApiTags("Purchase Requisitions")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller("purchase-requisitions")
export class RequisitionsController {
  constructor(private readonly requisitionsService: RequisitionsService) {}

  @Get()
  @AnyPermissions(...requisitionReadPermissions)
  @ApiOkResponse({
    description:
      "Paginated requisitions. Users with read-own access receive only their own records; users with read-all access receive all records.",
    schema: {
      example: {
        data: [
          {
            id: "41",
            requesterId: "7",
            status: "draft",
            items: [],
          },
        ],
        meta: {
          page: 1,
          pageSize: 20,
          totalItems: 1,
          totalPages: 1,
          sortBy: "createdAt",
          sortOrder: "desc",
        },
      },
    },
  })
  @ApiBadRequestResponse({
    description: "Invalid pagination or status filter.",
  })
  findAll(
    @Query() query: ListRequisitionsQueryDto,
    @CurrentUser() principal: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.findAll(
      query,
      this.requesterScope(principal),
    );
  }

  @Get(":requisitionId")
  @AnyPermissions(...requisitionReadPermissions)
  @ApiOkResponse({
    description: "The requisition and its requested product lines.",
  })
  @ApiBadRequestResponse({ description: "The requisition ID is invalid." })
  @ApiNotFoundResponse({
    description:
      "The requisition does not exist or is outside the requester's scope.",
  })
  findOne(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @CurrentUser() principal: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.findOne(
      requisitionId,
      this.requesterScope(principal),
    );
  }

  @Post()
  @Permissions(ResourcePermissions.requisitions.create)
  @ApiCreatedResponse({
    description: "A draft requisition and its initial lines were created.",
  })
  @ApiBadRequestResponse({
    description: "The requisition payload or product references are invalid.",
  })
  @ApiNotFoundResponse({
    description: "The requester or one of the products is unavailable.",
  })
  create(
    @Body() dto: CreateRequisitionDto,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.create(BigInt(requester.id), dto);
  }

  @Post("drafts")
  @Permissions(ResourcePermissions.requisitions.create)
  @ApiCreatedResponse({
    description: "An empty draft requisition was created.",
  })
  createDraft(@CurrentUser() requester: AuthenticatedPrincipal) {
    return this.requisitionsService.createDraft(BigInt(requester.id));
  }

  @Post(":requisitionId/items")
  @Permissions(ResourcePermissions.requisitions.create)
  @ApiCreatedResponse({
    description: "The product line was added to the owned draft.",
  })
  @ApiBadRequestResponse({
    description:
      "The item data is invalid or the draft has reached its line limit.",
  })
  @ApiConflictResponse({
    description:
      "The product is already present or the requisition is no longer a draft.",
  })
  @ApiNotFoundResponse({
    description: "The requisition, requester, or active product was not found.",
  })
  addItem(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @Body() dto: CreateRequisitionItemDto,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.addItem(
      requisitionId,
      BigInt(requester.id),
      dto,
    );
  }

  @Patch(":requisitionId/items/:itemId")
  @Permissions(ResourcePermissions.requisitions.create)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The requested quantity was updated on the owned draft line.",
  })
  @ApiBadRequestResponse({ description: "The updated quantity is invalid." })
  @ApiConflictResponse({
    description: "Only draft requisitions can be edited.",
  })
  @ApiNotFoundResponse({
    description: "The requisition or line was not found.",
  })
  updateItem(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @Param("itemId", ParseBigIntPipe) itemId: bigint,
    @Body() dto: UpdateRequisitionItemDto,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.updateItem(
      requisitionId,
      itemId,
      BigInt(requester.id),
      dto,
    );
  }

  @Delete(":requisitionId/items/:itemId")
  @Permissions(ResourcePermissions.requisitions.create)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The line was removed from the owned draft." })
  @ApiConflictResponse({
    description: "Only draft requisitions can be edited.",
  })
  @ApiNotFoundResponse({
    description: "The requisition or line was not found.",
  })
  removeItem(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @Param("itemId", ParseBigIntPipe) itemId: bigint,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.removeItem(
      requisitionId,
      itemId,
      BigInt(requester.id),
    );
  }

  @Post(":requisitionId/submit")
  @Permissions(ResourcePermissions.requisitions.submit)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The owned draft was submitted and the action audited.",
  })
  @ApiBadRequestResponse({
    description: "A requisition must contain at least one active product line.",
  })
  @ApiConflictResponse({
    description: "Only draft requisitions can be submitted.",
  })
  @ApiNotFoundResponse({
    description:
      "The requisition or a referenced active product was not found.",
  })
  submit(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.submit(requisitionId, BigInt(requester.id));
  }

  @Post(":requisitionId/cancel")
  @Permissions(ResourcePermissions.requisitions.cancel)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: "The owned requisition was cancelled and the action audited.",
  })
  @ApiConflictResponse({
    description: "The requisition cannot be cancelled in its current state.",
  })
  @ApiNotFoundResponse({
    description: "The requisition was not found in the requester's scope.",
  })
  cancel(
    @Param("requisitionId", ParseBigIntPipe) requisitionId: bigint,
    @CurrentUser() requester: AuthenticatedPrincipal,
  ) {
    return this.requisitionsService.cancel(requisitionId, BigInt(requester.id));
  }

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

  private requesterScope(
    principal: AuthenticatedPrincipal,
  ): bigint | undefined {
    return principal.permissions.includes(
      ResourcePermissions.requisitions.readAll,
    )
      ? undefined
      : BigInt(principal.id);
  }
}
