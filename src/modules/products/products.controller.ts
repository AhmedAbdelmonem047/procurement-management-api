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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Permissions } from "../../common/authorization/authorization.decorators.js";
import { ParseBigIntPipe } from "../../common/pipes/parse-bigint.pipe.js";
import { CreateProductDto } from "./dto/create-product.dto.js";
import { UpdateProductDto } from "./dto/update-product.dto.js";
import { ListProductsQueryDto } from "./dto/list-products-query.dto.js";
import { ProductsService } from "./products.service.js";

@ApiTags("Products")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller("products")
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Permissions("catalog.read")
  @ApiOkResponse({
    description: "Paginated products with their categories.",
    schema: {
      example: {
        data: [
          {
            id: "12",
            sku: "PAPER-A4-80G",
            name: "A4 Copy Paper 80gsm",
            categoryId: "4",
            unitPrice: "145.75",
            isActive: true,
            category: { id: "4", name: "Office Supplies", isActive: true },
          },
        ],
        meta: {
          page: 1,
          pageSize: 20,
          totalItems: 1,
          totalPages: 1,
          sortBy: "name",
          sortOrder: "asc",
        },
      },
    },
  })
  findAll(@Query() query: ListProductsQueryDto) {
    return this.productsService.findAll(query);
  }

  @Get(":id")
  @Permissions("catalog.read")
  @ApiOkResponse({ description: "The product, category, and supplier offers." })
  @ApiNotFoundResponse({ description: "The product does not exist." })
  findOne(@Param("id", ParseBigIntPipe) id: bigint) {
    return this.productsService.findOne(id);
  }

  @Post()
  @Permissions("catalog.manage")
  @ApiBody({
    type: CreateProductDto,
    examples: {
      copyPaper: {
        summary: "Create a product in an active category",
        value: {
          sku: "PAPER-A4-80G",
          name: "A4 Copy Paper 80gsm",
          categoryId: "4",
          unitPrice: 145.75,
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: "The product was created.",
    schema: {
      example: {
        id: "12",
        sku: "PAPER-A4-80G",
        name: "A4 Copy Paper 80gsm",
        categoryId: "4",
        unitPrice: "145.75",
        isActive: true,
        category: { id: "4", name: "Office Supplies", isActive: true },
      },
    },
  })
  @ApiBadRequestResponse({ description: "The product payload is invalid." })
  create(@Body() dto: CreateProductDto) {
    return this.productsService.create(dto);
  }

  @Patch(":id")
  @Permissions("catalog.manage")
  @ApiBody({
    type: UpdateProductDto,
    examples: {
      updatePrice: {
        summary: "Update the product name or base unit price",
        value: { name: "A4 Copy Paper 80gsm - 5 Ream Pack", unitPrice: 149.25 },
      },
    },
  })
  @ApiOkResponse({
    description: "The product was updated.",
    schema: {
      example: {
        id: "12",
        sku: "PAPER-A4-80G",
        name: "A4 Copy Paper 80gsm - 5 Ream Pack",
        categoryId: "4",
        unitPrice: "149.25",
        isActive: true,
      },
    },
  })
  @ApiBadRequestResponse({ description: "The update payload is invalid." })
  @ApiNotFoundResponse({
    description: "The active product or category does not exist.",
  })
  update(
    @Param("id", ParseBigIntPipe) id: bigint,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(id, dto);
  }

  @Delete(":id")
  @Permissions("catalog.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The product was archived." })
  @ApiNotFoundResponse({ description: "The product does not exist." })
  archive(@Param("id", ParseBigIntPipe) id: bigint) {
    return this.productsService.archive(id);
  }
}
