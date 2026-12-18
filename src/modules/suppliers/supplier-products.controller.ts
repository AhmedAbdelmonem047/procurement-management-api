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
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Permissions } from "../../common/authorization/authorization.decorators.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { CreateSupplierProductDto } from "./dto/create-supplier-product.dto.js";
import { UpdateSupplierProductDto } from "./dto/update-supplier-product.dto.js";
import { ListSupplierProductsQueryDto } from "./dto/list-supplier-products-query.dto.js";
import { SupplierProductsService } from "./supplier-products.service.js";

@ApiTags("Supplier offers")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller("suppliers/:supplierId/products")
export class SupplierProductsController {
  constructor(
    private readonly supplierProductsService: SupplierProductsService,
  ) {}

  @Get()
  @Permissions("catalog.read")
  @ApiOkResponse({
    description: "Paginated supplier-specific product offers.",
    schema: {
      example: {
        data: [
          {
            supplierId: "1",
            productId: "12",
            supplierSku: "NILE-PAPER-A4",
            unitPrice: "125.50",
            product: {
              id: "12",
              sku: "PAPER-A4-80G",
              name: "A4 Copy Paper 80gsm",
            },
          },
        ],
        meta: {
          page: 1,
          pageSize: 20,
          totalItems: 1,
          totalPages: 1,
          sortBy: "supplierSku",
          sortOrder: "asc",
        },
      },
    },
  })
  findAll(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Query() query: ListSupplierProductsQueryDto,
  ) {
    return this.supplierProductsService.findAll(supplierId, query);
  }

  @Get(":productId")
  @Permissions("catalog.read")
  @ApiOkResponse({ description: "The supplier-specific product offer." })
  @ApiNotFoundResponse({ description: "The supplier offer does not exist." })
  findOne(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Param("productId", ParseBigIntPipe) productId: bigint,
  ) {
    return this.supplierProductsService.findOne(supplierId, productId);
  }

  @Post()
  @Permissions("catalog.manage")
  @ApiBody({
    type: CreateSupplierProductDto,
    examples: {
      supplierPricing: {
        summary: "Set a supplier-specific SKU and unit price",
        value: {
          productId: "12",
          supplierSku: "NILE-PAPER-A4",
          unitPrice: 125.5,
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: "The supplier offer was created.",
    schema: {
      example: {
        supplierId: "1",
        productId: "12",
        supplierSku: "NILE-PAPER-A4",
        unitPrice: "125.50",
        product: { id: "12", sku: "PAPER-A4-80G", name: "A4 Copy Paper 80gsm" },
      },
    },
  })
  @ApiBadRequestResponse({ description: "The offer payload is invalid." })
  @ApiConflictResponse({
    description: "The supplier/product or supplier SKU already exists.",
  })
  create(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Body() dto: CreateSupplierProductDto,
  ) {
    return this.supplierProductsService.create(supplierId, dto);
  }

  @Patch(":productId")
  @Permissions("catalog.manage")
  @ApiBody({
    type: UpdateSupplierProductDto,
    examples: {
      updatePrice: {
        summary: "Update a supplier-specific price",
        value: { supplierSku: "NILE-PAPER-A4-V2", unitPrice: 119.75 },
      },
    },
  })
  @ApiOkResponse({
    description: "The supplier offer and its price were updated.",
    schema: {
      example: {
        supplierId: "1",
        productId: "12",
        supplierSku: "NILE-PAPER-A4-V2",
        unitPrice: "119.75",
      },
    },
  })
  @ApiNotFoundResponse({ description: "The supplier offer does not exist." })
  update(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Param("productId", ParseBigIntPipe) productId: bigint,
    @Body() dto: UpdateSupplierProductDto,
  ) {
    return this.supplierProductsService.update(supplierId, productId, dto);
  }

  @Delete(":productId")
  @Permissions("catalog.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The supplier offer was removed." })
  @ApiConflictResponse({
    description: "The offer is referenced by a purchase order.",
  })
  @ApiNotFoundResponse({ description: "The supplier offer does not exist." })
  remove(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Param("productId", ParseBigIntPipe) productId: bigint,
  ) {
    return this.supplierProductsService.remove(supplierId, productId);
  }
}
