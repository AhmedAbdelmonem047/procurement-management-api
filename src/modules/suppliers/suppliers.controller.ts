import {
  Body,
  Controller,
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
import { CreateSupplierDto } from "./dto/create-supplier.dto.js";
import { UpdateSupplierDto } from "./dto/update-supplier.dto.js";
import { CreateSupplierContactDto } from "./dto/create-supplier-contact.dto.js";
import { UpdateSupplierContactDto } from "./dto/update-supplier-contact.dto.js";
import { ListSuppliersQueryDto } from "./dto/list-suppliers-query.dto.js";
import { ListSupplierContactsQueryDto } from "./dto/list-supplier-contacts-query.dto.js";
import { SuppliersService } from "./suppliers.service.js";

@ApiTags("Suppliers")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required." })
@ApiForbiddenResponse({
  description: "The user lacks the required permission.",
})
@Controller("suppliers")
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @Permissions("suppliers.read")
  @ApiOkResponse({
    description: "Paginated suppliers and active contacts.",
    schema: {
      example: {
        data: [
          {
            id: "1",
            name: "Nile Office Supplies",
            isActive: true,
            contacts: [
              {
                id: "10",
                name: "Mona Hassan",
                email: "mona@example.com",
                isPrimary: true,
                isActive: true,
              },
            ],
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
  @ApiBadRequestResponse({
    description: "Invalid pagination or filter values.",
  })
  findAll(@Query() query: ListSuppliersQueryDto) {
    return this.suppliersService.findAll(query);
  }

  @Get(":supplierId")
  @Permissions("suppliers.read")
  @ApiOkResponse({ description: "The supplier and its active contacts." })
  @ApiNotFoundResponse({ description: "The supplier does not exist." })
  findOne(@Param("supplierId", ParseBigIntPipe) supplierId: bigint) {
    return this.suppliersService.findOne(supplierId);
  }

  @Post()
  @Permissions("suppliers.manage")
  @ApiBody({
    type: CreateSupplierDto,
    examples: {
      withPrimaryContact: {
        summary: "Create a supplier with its primary contact",
        value: {
          name: "Nile Office Supplies",
          contacts: [
            {
              name: "Mona Hassan",
              email: "mona@example.com",
              phone: "+20 100 123 4567",
              jobTitle: "Account Manager",
              isPrimary: true,
            },
          ],
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: "The supplier was created.",
    schema: {
      example: {
        id: "1",
        name: "Nile Office Supplies",
        isActive: true,
        contacts: [
          {
            id: "10",
            name: "Mona Hassan",
            email: "mona@example.com",
            phone: "+20 100 123 4567",
            jobTitle: "Account Manager",
            isPrimary: true,
            isActive: true,
          },
        ],
      },
    },
  })
  @ApiBadRequestResponse({
    description: "The supplier or contact data is invalid.",
  })
  create(@Body() dto: CreateSupplierDto) {
    return this.suppliersService.create(dto);
  }

  @Patch(":supplierId")
  @Permissions("suppliers.manage")
  @ApiBody({
    type: UpdateSupplierDto,
    examples: {
      rename: {
        summary: "Update the supplier name",
        value: { name: "Nile Office Supplies - Alexandria" },
      },
    },
  })
  @ApiOkResponse({
    description: "The supplier was updated.",
    schema: {
      example: {
        id: "1",
        name: "Nile Office Supplies - Alexandria",
        isActive: true,
      },
    },
  })
  @ApiBadRequestResponse({ description: "The update payload is invalid." })
  @ApiNotFoundResponse({ description: "The active supplier does not exist." })
  update(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.suppliersService.update(supplierId, dto);
  }

  @Patch(":supplierId/deactivate")
  @Permissions("suppliers.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The supplier was deactivated." })
  @ApiNotFoundResponse({ description: "The supplier does not exist." })
  deactivate(@Param("supplierId", ParseBigIntPipe) supplierId: bigint) {
    return this.suppliersService.deactivate(supplierId);
  }

  @Get(":supplierId/contacts")
  @Permissions("suppliers.read")
  @ApiOkResponse({
    description: "Paginated supplier contacts.",
    schema: {
      example: {
        data: [
          {
            id: "10",
            supplierId: "1",
            name: "Mona Hassan",
            email: "mona@example.com",
            isPrimary: true,
            isActive: true,
          },
        ],
        meta: {
          page: 1,
          pageSize: 20,
          totalItems: 1,
          totalPages: 1,
          sortBy: "isPrimary,name",
          sortOrder: "asc",
        },
      },
    },
  })
  @ApiNotFoundResponse({ description: "The supplier does not exist." })
  findContacts(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Query() query: ListSupplierContactsQueryDto,
  ) {
    return this.suppliersService.findContacts(supplierId, query);
  }

  @Post(":supplierId/contacts")
  @Permissions("suppliers.manage")
  @ApiBody({
    type: CreateSupplierContactDto,
    examples: {
      primaryContact: {
        summary: "Add a primary supplier contact",
        value: {
          name: "Mona Hassan",
          email: "mona@example.com",
          phone: "+20 100 123 4567",
          jobTitle: "Account Manager",
          isPrimary: true,
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: "The supplier contact was created.",
    schema: {
      example: {
        id: "10",
        supplierId: "1",
        name: "Mona Hassan",
        email: "mona@example.com",
        phone: "+20 100 123 4567",
        jobTitle: "Account Manager",
        isPrimary: true,
        isActive: true,
      },
    },
  })
  @ApiNotFoundResponse({ description: "The active supplier does not exist." })
  createContact(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Body() dto: CreateSupplierContactDto,
  ) {
    return this.suppliersService.createContact(supplierId, dto);
  }

  @Patch(":supplierId/contacts/:contactId")
  @Permissions("suppliers.manage")
  @ApiBody({
    type: UpdateSupplierContactDto,
    examples: {
      updateContact: {
        summary: "Update a supplier contact",
        value: { phone: "+20 100 765 4321", isPrimary: true },
      },
    },
  })
  @ApiOkResponse({
    description: "The supplier contact was updated.",
    schema: {
      example: {
        id: "10",
        supplierId: "1",
        name: "Mona Hassan",
        phone: "+20 100 765 4321",
        isPrimary: true,
        isActive: true,
      },
    },
  })
  @ApiNotFoundResponse({
    description: "The active supplier or contact does not exist.",
  })
  updateContact(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Param("contactId", ParseBigIntPipe) contactId: bigint,
    @Body() dto: UpdateSupplierContactDto,
  ) {
    return this.suppliersService.updateContact(supplierId, contactId, dto);
  }

  @Patch(":supplierId/contacts/:contactId/deactivate")
  @Permissions("suppliers.manage")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: "The supplier contact was deactivated." })
  @ApiNotFoundResponse({
    description: "The supplier or contact does not exist.",
  })
  deactivateContact(
    @Param("supplierId", ParseBigIntPipe) supplierId: bigint,
    @Param("contactId", ParseBigIntPipe) contactId: bigint,
  ) {
    return this.suppliersService.deactivateContact(supplierId, contactId);
  }
}
