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
import { CreateCategoryDto } from "./dto/create-category.dto.js";
import { UpdateCategoryDto } from "./dto/update-category.dto.js";
import { ListCategoriesQueryDto } from "./dto/list-categories-query.dto.js";
import { CategoriesService } from "./categories.service.js";

@ApiTags("Categories")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller("categories")
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @Permissions("catalog.read")
  @ApiOkResponse({
    description: "Paginated categories.",
    schema: {
      example: {
        data: [
          {
            id: "4",
            name: "Office Supplies",
            description: "Paper, stationery, and office consumables.",
            isActive: true,
            _count: { products: 12 },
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
  findAll(@Query() query: ListCategoriesQueryDto) {
    return this.categoriesService.findAll(query);
  }

  @Get(":id")
  @Permissions("catalog.read")
  @ApiOkResponse({ description: "The requested category." })
  @ApiNotFoundResponse({ description: "The category does not exist." })
  findOne(@Param("id", ParseBigIntPipe) id: bigint) {
    return this.categoriesService.findOne(id);
  }

  @Post()
  @Permissions("catalog.manage")
  @ApiBody({
    type: CreateCategoryDto,
    examples: {
      officeSupplies: {
        summary: "Create an office supplies category",
        value: {
          name: "Office Supplies",
          description: "Paper, stationery, and office consumables.",
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: "The category was created.",
    schema: {
      example: {
        id: "4",
        name: "Office Supplies",
        description: "Paper, stationery, and office consumables.",
        isActive: true,
        _count: { products: 0 },
      },
    },
  })
  @ApiBadRequestResponse({ description: "The category payload is invalid." })
  create(@Body() dto: CreateCategoryDto) {
    return this.categoriesService.create(dto);
  }

  @Patch(":id")
  @Permissions("catalog.manage")
  @ApiBody({
    type: UpdateCategoryDto,
    examples: {
      rename: {
        summary: "Rename a category or revise its description",
        value: {
          name: "Office and Stationery Supplies",
          description: "Office paper, stationery, and consumables.",
        },
      },
    },
  })
  @ApiOkResponse({
    description: "The category was updated.",
    schema: {
      example: {
        id: "4",
        name: "Office and Stationery Supplies",
        description: "Office paper, stationery, and consumables.",
        isActive: true,
        _count: { products: 0 },
      },
    },
  })
  @ApiBadRequestResponse({ description: "The update payload is invalid." })
  @ApiNotFoundResponse({ description: "The active category does not exist." })
  update(
    @Param("id", ParseBigIntPipe) id: bigint,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(id, dto);
  }

  @Delete(":id")
  @Permissions("catalog.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The category was archived." })
  @ApiConflictResponse({
    description: "The category still has active products.",
  })
  @ApiNotFoundResponse({ description: "The category does not exist." })
  archive(@Param("id", ParseBigIntPipe) id: bigint) {
    return this.categoriesService.archive(id);
  }
}
