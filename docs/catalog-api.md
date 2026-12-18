# Supplier and catalogue API

All endpoints require `Authorization: Bearer <access-token>`. Authorization is enforced by the global JWT, role, and permission guards. No supplier or catalogue route is public.

IDs are serialized as decimal strings because PostgreSQL uses `BIGINT` primary keys. Monetary values use the database decimal representation.

## Suppliers and supplier contacts

| Method  | Path                                                    | Permission         | Behavior                                                                    |
| ------- | ------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------- |
| `POST`  | `/suppliers`                                            | `suppliers.manage` | Create a supplier. Optional `contacts` may be included in the same request. |
| `GET`   | `/suppliers`                                            | `suppliers.read`   | List suppliers with active contacts.                                        |
| `GET`   | `/suppliers/:supplierId`                                | `suppliers.read`   | Read a supplier and its active contacts.                                    |
| `PATCH` | `/suppliers/:supplierId`                                | `suppliers.manage` | Update the supplier name.                                                   |
| `PATCH` | `/suppliers/:supplierId/deactivate`                     | `suppliers.manage` | Soft-deactivate the supplier (`isActive = false`).                          |
| `GET`   | `/suppliers/:supplierId/contacts`                       | `suppliers.read`   | List contacts for a supplier.                                               |
| `POST`  | `/suppliers/:supplierId/contacts`                       | `suppliers.manage` | Add a contact.                                                              |
| `PATCH` | `/suppliers/:supplierId/contacts/:contactId`            | `suppliers.manage` | Update a contact and optionally make it primary.                            |
| `PATCH` | `/suppliers/:supplierId/contacts/:contactId/deactivate` | `suppliers.manage` | Soft-deactivate a contact.                                                  |

Only one active contact per supplier can be primary. A partial unique database index enforces this invariant, and contact create/update operations serialize on the supplier row before replacing the primary contact. When a contact is created or updated with `isPrimary: true`, the previous primary contact is cleared in the same database transaction. Deactivating a primary contact also clears its primary flag. Deactivating a supplier does not delete its contacts or supplier offers. Contact creation and updates are rejected for inactive suppliers.

## Categories and products

| Method   | Path              | Permission       | Behavior                                                |
| -------- | ----------------- | ---------------- | ------------------------------------------------------- |
| `POST`   | `/categories`     | `catalog.manage` | Create a category.                                      |
| `GET`    | `/categories`     | `catalog.read`   | List categories.                                        |
| `GET`    | `/categories/:id` | `catalog.read`   | Read a category.                                        |
| `PATCH`  | `/categories/:id` | `catalog.manage` | Update category name or description.                    |
| `DELETE` | `/categories/:id` | `catalog.manage` | Archive the category (`isActive = false`).              |
| `POST`   | `/products`       | `catalog.manage` | Create a product in an existing active category.        |
| `GET`    | `/products`       | `catalog.read`   | List products with category details.                    |
| `GET`    | `/products/:id`   | `catalog.read`   | Read a product, category, and supplier offers.          |
| `PATCH`  | `/products/:id`   | `catalog.manage` | Update product SKU, name, category, or base unit price. |
| `DELETE` | `/products/:id`   | `catalog.manage` | Archive the product (`isActive = false`).               |

Category archive is rejected with `409 Conflict` while the category has active products. Product archive is a soft operation, so historical requisition, purchase-order, receipt, and inventory foreign keys remain intact. New products cannot be assigned to archived categories. Product and category names/SKUs are not silently rewritten beyond trimming and uppercase normalization of SKU values.

The `categories.is_active` column is added by the migration `20261214_add_category_archive_flag`; apply pending Prisma migrations before using the category endpoints.

## Supplier-specific product offers

| Method   | Path                                         | Permission       | Behavior                                                                                                 |
| -------- | -------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------- |
| `POST`   | `/suppliers/:supplierId/products`            | `catalog.manage` | Create an offer for an existing active product, including supplier SKU and supplier-specific unit price. |
| `GET`    | `/suppliers/:supplierId/products`            | `catalog.read`   | List the supplier's offers with product/category details.                                                |
| `GET`    | `/suppliers/:supplierId/products/:productId` | `catalog.read`   | Read one supplier/product offer.                                                                         |
| `PATCH`  | `/suppliers/:supplierId/products/:productId` | `catalog.manage` | Update the supplier SKU and/or supplier-specific price.                                                  |
| `DELETE` | `/suppliers/:supplierId/products/:productId` | `catalog.manage` | Remove an offer if no purchase-order line references it.                                                 |

The database enforces one offer per `(supplierId, productId)` pair and one supplier SKU per supplier. Prices are stored on the supplier-product relationship; the product's `unitPrice` remains the catalogue/base price. An offer referenced by a purchase order cannot be removed. Offers cannot be created or updated for inactive suppliers or archived products.

## Filtering, sorting, and pagination

List endpoints accept `page` (default `1`) and `pageSize` (default `20`, maximum `100`). `sortOrder` defaults to `asc`. If `isActive` is omitted, active and inactive records are not restricted by status. They return the records in `data` and paging details in `meta`:

```json
{
  "data": [],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "totalItems": 0,
    "totalPages": 0,
    "sortBy": "name",
    "sortOrder": "asc"
  }
}
```

Supported query parameters:

- Suppliers: `search`, `isActive`, `sortBy` (`name`, `createdAt`, `updatedAt`).
- Supplier contacts: `search`, `isActive`; contacts are ordered primary-first, then by name.
- Categories: `search`, `isActive`; sorted by `name`.
- Products: `search`, `categoryId`, `isActive`, `sortBy` (`sku`, `name`, `unitPrice`, `createdAt`, `updatedAt`).
- Supplier offers: `search`, `sortBy` (`supplierSku`, `unitPrice`, `createdAt`, `updatedAt`).
- All list endpoints accept `sortOrder` (`asc` or `desc`) where sorting is supported.

`search` is case-insensitive. `isActive` accepts only `true` or `false`. Unknown query or body properties are rejected by the global validation pipe. Pagination values are validated; an invalid value is not silently defaulted.

## Consistent errors

Errors use this response structure:

```json
{
  "statusCode": 404,
  "error": {
    "code": "NOT_FOUND",
    "message": "Supplier not found"
  },
  "timestamp": "2026-12-14T12:00:00.000Z",
  "path": "/suppliers/999"
}
```

Validation messages may be an array. Known Prisma errors are translated to stable HTTP responses: unique violations to `409`, relation/delete conflicts to `409`, missing records to `404`, and invalid database values to `400`. Unexpected failures return a generic `500` message without exposing internal exception details.

## Swagger examples and tests

In non-production environments, open `http://localhost:3000/docs` for Swagger UI or `http://localhost:3000/docs-json` for the OpenAPI document. Supplier creation (including nested primary contacts), contact creation/update, category and product creation/update, and supplier-specific offer creation/update include representative request examples. List and create operations include example responses. IDs are shown as strings to match the API's BigInt JSON serialization.

Run the supplier and catalogue service and HTTP tests with:

```powershell
npm run test:supplier-catalog
```

The service tests use mocked Prisma delegates to verify primary-contact replacement, active supplier/category rules, category archive protection, supplier-specific prices, DTO validation, and pagination. The HTTP tests start a Nest application with the real supplier and catalogue controllers and authorization guards, then verify that missing credentials return `401`, missing permissions return `403`, and the `suppliers.read`, `suppliers.manage`, `catalog.read`, and `catalog.manage` policies behave independently. They also assert that the expected Swagger examples are present in the generated OpenAPI document.
