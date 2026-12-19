# Procurement Management API — Application Entity Relationship Diagram

## Schema authority

For the application database, the **application schema source of truth** is the combination of:

- `prisma/schema.prisma` — model fields, scalar types, relations, primary keys, unique keys, and indexes.
- `prisma/migrations/` — the committed, ordered PostgreSQL migration history. The initial `0_init` migration also contains the SQL-only PostgreSQL CHECK constraints, the partial unique index, and the additional receipt-item/product foreign key.

The files in `database/sql-practice/` remain preserved learning/reference material. They describe the raw-SQL exercises and are not replayed against the application database after Prisma migrations are adopted. Where the application model intentionally differs from the learning schema, this document describes the Prisma application model.

The diagram uses physical PostgreSQL table names and physical column names. Prisma model `Approval` maps to `purchase_order_approvals`; field names use Prisma camelCase and map to snake_case columns where configured.

## Complete Prisma ERD

The source diagram is also maintained in `docs/erd.mmd`.

```mermaid
%% Procurement Management API application ERD (Prisma ORM 7).
%% Physical PostgreSQL table and column names are shown in snake_case.
%% Approval maps to purchase_order_approvals.

erDiagram
    USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : assigned_to
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included_in
    USERS ||--o{ REFRESH_SESSIONS : owns
    REFRESH_SESSIONS o|--o| REFRESH_SESSIONS : replaced_by

    SUPPLIERS ||--o{ SUPPLIER_CONTACTS : has
    SUPPLIERS ||--o{ SUPPLIER_PRODUCTS : offers
    PRODUCTS ||--o{ SUPPLIER_PRODUCTS : sourced_as
    CATEGORIES ||--o{ PRODUCTS : classifies

    USERS ||--o{ PURCHASE_REQUISITIONS : requests
    PURCHASE_REQUISITIONS ||--o{ PURCHASE_REQUISITION_ITEMS : contains
    PRODUCTS ||--o{ PURCHASE_REQUISITION_ITEMS : requested_as
    PURCHASE_REQUISITIONS ||--o{ PURCHASE_ORDERS : results_in
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    USERS o|--o{ PURCHASE_ORDERS : creates
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_ITEMS : contains
    PURCHASE_REQUISITION_ITEMS ||--o{ PURCHASE_ORDER_ITEMS : fulfilled_by
    SUPPLIER_PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : supplier_offer
    PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : identifies
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_APPROVALS : has_decisions
    USERS ||--o{ PURCHASE_ORDER_APPROVALS : decides

    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : has_receipts
    USERS ||--o{ GOODS_RECEIPTS : receives
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_ITEMS : contains
    PURCHASE_ORDER_ITEMS ||--o{ GOODS_RECEIPT_ITEMS : received_against
    PRODUCTS ||--o{ GOODS_RECEIPT_ITEMS : identifies

    PRODUCTS ||--o| INVENTORY_BALANCES : has_balance
    PRODUCTS ||--o{ INVENTORY_MOVEMENTS : ledger_entries
    GOODS_RECEIPT_ITEMS ||--o| INVENTORY_MOVEMENTS : may_create_receipt_movement
    USERS o|--o{ INVENTORY_MOVEMENTS : performs

    USERS o|--o{ AUDIT_LOGS : acts_in

    USERS {
        BIGINT id PK
        VARCHAR email UK
        VARCHAR password_hash
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    ROLES {
        BIGINT id PK
        VARCHAR name UK
        TEXT description
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    PERMISSIONS {
        BIGINT id PK
        VARCHAR code UK
        TEXT description
        TIMESTAMPTZ created_at
    }
    USER_ROLES {
        BIGINT user_id PK, FK
        BIGINT role_id PK, FK
        TIMESTAMPTZ created_at
    }
    ROLE_PERMISSIONS {
        BIGINT role_id PK, FK
        BIGINT permission_id PK, FK
        TIMESTAMPTZ created_at
    }
    REFRESH_SESSIONS {
        BIGINT id PK
        BIGINT user_id FK
        VARCHAR token_hash UK
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ revoked_at
        BIGINT replaced_by_session_id FK, UK
        VARCHAR user_agent
        INET ip_address
        TIMESTAMPTZ created_at
    }
    SUPPLIERS {
        BIGINT id PK
        VARCHAR name
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    SUPPLIER_CONTACTS {
        BIGINT id PK
        BIGINT supplier_id FK
        VARCHAR name
        VARCHAR email
        VARCHAR phone
        VARCHAR job_title
        BOOLEAN is_primary
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    CATEGORIES {
        BIGINT id PK
        VARCHAR name UK
        TEXT description
        BOOLEAN is_active
    }
    PRODUCTS {
        BIGINT id PK
        VARCHAR sku UK
        VARCHAR name
        BIGINT category_id FK
        NUMERIC unit_price
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    SUPPLIER_PRODUCTS {
        BIGINT id PK
        BIGINT supplier_id FK
        BIGINT product_id FK
        VARCHAR supplier_sku
        NUMERIC unit_price
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    PURCHASE_REQUISITIONS {
        BIGINT id PK
        BIGINT requester_id FK
        VARCHAR status
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    PURCHASE_REQUISITION_ITEMS {
        BIGINT id PK
        BIGINT purchase_requisition_id FK
        BIGINT product_id FK
        INTEGER quantity
    }
    PURCHASE_ORDERS {
        BIGINT id PK
        BIGINT purchase_requisition_id FK
        BIGINT supplier_id FK
        BIGINT created_by_id FK
        VARCHAR status
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    PURCHASE_ORDER_ITEMS {
        BIGINT id PK
        BIGINT purchase_order_id FK
        BIGINT purchase_requisition_id FK
        BIGINT supplier_id FK
        BIGINT product_id FK
        INTEGER quantity
        NUMERIC unit_price
    }
    PURCHASE_ORDER_APPROVALS {
        BIGINT id PK
        BIGINT purchase_order_id FK
        BIGINT approver_id FK
        VARCHAR status
        TIMESTAMPTZ decided_at
    }
    GOODS_RECEIPTS {
        BIGINT id PK
        BIGINT purchase_order_id FK
        BIGINT received_by FK
        VARCHAR supplier_delivery_reference
        VARCHAR status
        TIMESTAMPTZ received_at
        TIMESTAMPTZ posted_at
        TEXT notes
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    GOODS_RECEIPT_ITEMS {
        BIGINT id PK
        BIGINT goods_receipt_id FK
        BIGINT purchase_order_id FK
        BIGINT product_id FK
        INTEGER quantity_accepted
        INTEGER quantity_rejected
        TEXT notes
    }
    INVENTORY_MOVEMENTS {
        BIGINT id PK
        BIGINT product_id FK
        VARCHAR movement_type
        BIGINT quantity_delta
        BIGINT goods_receipt_item_id FK, UK
        BIGINT performed_by FK
        TIMESTAMPTZ movement_at
        TEXT reference_note
    }
    INVENTORY_BALANCES {
        BIGINT product_id PK, FK
        BIGINT quantity_on_hand
        TIMESTAMPTZ updated_at
    }
    IDEMPOTENCY_RECORDS {
        BIGINT id PK
        VARCHAR operation
        VARCHAR idempotency_key
        CHAR request_hash
        VARCHAR status
        SMALLINT response_status_code
        JSONB response_body
        TIMESTAMPTZ created_at
        TIMESTAMPTZ completed_at
        TIMESTAMPTZ expires_at
    }
    AUDIT_LOGS {
        BIGINT id PK
        BIGINT actor_id FK
        VARCHAR action
        VARCHAR entity_type
        VARCHAR entity_id
        JSONB old_values
        JSONB new_values
        JSONB metadata
        INET ip_address
        VARCHAR user_agent
        TIMESTAMPTZ created_at
    }
```

## Model inventory

There are **22 Prisma models** across authentication/RBAC, supplier/catalogue, procurement, receiving/inventory, idempotency, and auditing.

| Prisma model              | PostgreSQL table             | Primary key                | Important unique keys                                              |
| ------------------------- | ---------------------------- | -------------------------- | ------------------------------------------------------------------ |
| `User`                    | `users`                      | `id`                       | `email`                                                            |
| `Role`                    | `roles`                      | `id`                       | `name`                                                             |
| `Permission`              | `permissions`                | `id`                       | `code`                                                             |
| `UserRole`                | `user_roles`                 | `(user_id, role_id)`       | Composite PK prevents duplicate role assignment                    |
| `RolePermission`          | `role_permissions`           | `(role_id, permission_id)` | Composite PK prevents duplicate grants                             |
| `RefreshSession`          | `refresh_sessions`           | `id`                       | `token_hash`; nullable `replaced_by_session_id`                    |
| `Supplier`                | `suppliers`                  | `id`                       | —                                                                  |
| `SupplierContact`         | `supplier_contacts`          | `id`                       | Partial unique active-primary contact per supplier                 |
| `Category`                | `categories`                 | `id`                       | `name`                                                             |
| `Product`                 | `products`                   | `id`                       | `sku`                                                              |
| `SupplierProduct`         | `supplier_products`          | `id`                       | `(supplier_id, product_id)`; `(supplier_id, supplier_sku)`         |
| `PurchaseRequisition`     | `purchase_requisitions`      | `id`                       | —                                                                  |
| `PurchaseRequisitionItem` | `purchase_requisition_items` | `id`                       | `(purchase_requisition_id, product_id)`                            |
| `PurchaseOrder`           | `purchase_orders`            | `id`                       | `(id, purchase_requisition_id, supplier_id)` for composite line FK |
| `PurchaseOrderItem`       | `purchase_order_items`       | `id`                       | `(purchase_order_id, product_id)`                                  |
| `Approval`                | `purchase_order_approvals`   | `id`                       | —                                                                  |
| `GoodsReceipt`            | `goods_receipts`             | `id`                       | `(id, purchase_order_id)`                                          |
| `GoodsReceiptItem`        | `goods_receipt_items`        | `id`                       | `(goods_receipt_id, product_id)`; `(id, product_id)`               |
| `InventoryBalance`        | `inventory_balances`         | `product_id`               | PK is also the Product FK; one balance per product                 |
| `InventoryMovement`       | `inventory_movements`        | `id`                       | nullable `goods_receipt_item_id`                                   |
| `IdempotencyRecord`       | `idempotency_records`        | `id`                       | `(operation, idempotency_key)`                                     |
| `AuditLog`                | `audit_logs`                 | `id`                       | —                                                                  |

## Relationships and cardinality

### Authentication and role-based access control

- `users` to `user_roles` and `roles` to `user_roles` are one-to-many. `user_roles` is an explicit join model with a composite primary key `(user_id, role_id)` and cascading deletes from either parent.
- `roles` to `role_permissions` and `permissions` to `role_permissions` are one-to-many. `role_permissions` is an explicit join model with composite primary key `(role_id, permission_id)` and cascading deletes from either parent.
- A user can own many refresh sessions. Each refresh session belongs to one user. A nullable, unique `replaced_by_session_id` links a prior session to the replacement session; the relation is self-referential and uses `ON DELETE SET NULL`.

### Suppliers and catalogue

- A supplier can have many contacts and supplier-product offers. Each contact belongs to one supplier; deleting a supplier cascades to its contacts. A partial unique index allows at most one contact per supplier where both `is_primary` and `is_active` are true.
- Categories classify products; each product belongs to one category. The category FK uses `ON DELETE RESTRICT`.
- Suppliers and products form a many-to-many relation through `supplier_products`. `(supplier_id, product_id)` ensures one offer per supplier/product pair; `(supplier_id, supplier_sku)` prevents duplicate supplier SKUs within a supplier.

### Requisitions, purchase orders, and approvals

- A user can request many requisitions; each requisition has one requester.
- A requisition contains zero or more requisition items. A product can appear at most once per requisition through `(purchase_requisition_id, product_id)` uniqueness.
- A requisition can result in multiple purchase orders, including orders to different suppliers. Each order references one requisition and one supplier.
- A purchase order contains zero or more order items. Each line is constrained to the exact purchase-order header, requisition item, and supplier offer using composite foreign keys. The product ID is also referenced directly by `product_id`. Order lines preserve the ordered quantity and supplier-offer unit-price snapshot; a database trigger rejects updates and deletes so historical line commitments cannot be rewritten.
- `Approval` maps to the historical physical table `purchase_order_approvals`. Each decision belongs to one purchase order and one approving user. An order and an approver may have multiple decision rows over time; the model does not impose a unique pair. Approval/rejection writes the decision and order status atomically, and `decided_at` is database-generated. A database trigger rejects updates/deletes to decision rows so approval history remains append-only.

### Receiving and inventory

- A purchase order can have many goods receipts to support partial deliveries. Each receipt belongs to one purchase order and one receiving user.
- A receipt contains one or more receipt items. Composite foreign keys ensure the receipt item references the matching order and a product line on that order.
- A product can have zero or one inventory-balance row. `inventory_balances.product_id` is both its PK and FK, so there is at most one current balance per product. This model is a single stock pool; warehouse/location inventory is not modelled yet.
- A product has many inventory movements. A movement can optionally identify the user who performed it. A goods-receipt item can have at most one linked inventory movement because `goods_receipt_item_id` is nullable and unique.
- The initial migration adds a second composite FK `(goods_receipt_item_id, product_id) -> goods_receipt_items(id, product_id)`. This ensures a receipt movement cannot reference a receipt line for another product. The ordinary single-column Prisma relation remains nullable and Prisma-compatible.

### Idempotency and audit

- `idempotency_records` is intentionally standalone and has no FK to users, orders, receipts, or other business rows. `(operation, idempotency_key)` uniquely identifies an operation-scoped request.
- `audit_logs.actor_id` is nullable and references `users.id` with `ON DELETE SET NULL`. `entity_type` and `entity_id` form a polymorphic reference and deliberately have no FK to a single business table.

## PostgreSQL integrity rules

Prisma schema validation does not prove that the local database has every migrated constraint. The initial migration includes these SQL-only rules in addition to the PK, FK, unique, and index definitions represented by Prisma.

### CHECK constraints

| Table                        | CHECK rules                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                      | nonblank email; nonblank password hash                                                                                                                               |
| `roles`                      | nonblank name                                                                                                                                                        |
| `permissions`                | nonblank permission code                                                                                                                                             |
| `refresh_sessions`           | nonblank token hash; expiry after creation; a session cannot replace itself                                                                                          |
| `suppliers`                  | nonblank name                                                                                                                                                        |
| `supplier_contacts`          | nonblank name; optional email/phone must be nonblank when supplied                                                                                                   |
| `categories`                 | nonblank name                                                                                                                                                        |
| `products`                   | nonblank SKU/name; unit price non-negative                                                                                                                           |
| `supplier_products`          | nonblank supplier SKU; unit price positive                                                                                                                           |
| `purchase_requisitions`      | status in `draft`, `submitted`, `approved`, `rejected`, `cancelled`                                                                                                  |
| `purchase_requisition_items` | quantity positive                                                                                                                                                    |
| `purchase_orders`            | status in `draft`, `pending_approval`, `approved`, `rejected`, `issued`, `partially_received`, `received`, `cancelled`                                               |
| `purchase_order_items`       | quantity and unit price positive                                                                                                                                     |
| `purchase_order_approvals`   | status is `approved` or `rejected`                                                                                                                                   |
| `goods_receipts`             | status allowlist; optional delivery reference nonblank; `posted_at` present iff posted; posting not before receipt                                                   |
| `goods_receipt_items`        | accepted/rejected quantities non-negative; their sum positive                                                                                                        |
| `inventory_balances`         | quantity on hand non-negative                                                                                                                                        |
| `inventory_movements`        | movement type and quantity sign are consistent; receipt movements require a receipt item; issue/adjustment movements do not                                          |
| `idempotency_records`        | nonblank operation/key; lowercase 64-hex request hash; valid status and HTTP response code; response/completion fields consistent with status; expiry after creation |
| `audit_logs`                 | nonblank action, entity type, and entity ID                                                                                                                          |

The partial unique index `uq_supplier_contacts_one_primary_per_supplier` enforces at most one active primary contact per supplier. The migration also adds `fk_inventory_movements_receipt_item_product`, the composite receipt-item/product FK described above.

### Composite foreign keys

| Child table and columns                                                         | Referenced table and columns                                      | Purpose                                                                        |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `purchase_order_items(purchase_order_id, purchase_requisition_id, supplier_id)` | `purchase_orders(id, purchase_requisition_id, supplier_id)`       | Prevents a line from diverging from its order header's requisition or supplier |
| `purchase_order_items(purchase_requisition_id, product_id)`                     | `purchase_requisition_items(purchase_requisition_id, product_id)` | Ensures the ordered product was requested on that requisition                  |
| `purchase_order_items(supplier_id, product_id)`                                 | `supplier_products(supplier_id, product_id)`                      | Ensures the selected supplier offers the ordered product                       |
| `goods_receipt_items(goods_receipt_id, purchase_order_id)`                      | `goods_receipts(id, purchase_order_id)`                           | Ensures the receipt item belongs to the matching receipt/order                 |
| `goods_receipt_items(purchase_order_id, product_id)`                            | `purchase_order_items(purchase_order_id, product_id)`             | Ensures the received product is a line on the receipt's order                  |
| `inventory_movements(goods_receipt_item_id, product_id)`                        | `goods_receipt_items(id, product_id)`                             | Ensures a receipt movement points to the same product as its receipt line      |

## Verification against PostgreSQL

Run the read-only verification script after migration and seed:

```powershell
psql -h localhost -p 5432 -U postgres -d procurement_db `
  -v ON_ERROR_STOP=1 `
  -f .\prisma\sql\verify-initial-schema.sql
```

The script checks the expected FK column mappings, primary/unique keys, all named CHECK constraints (and that they are validated), the partial unique index, and the canonical RBAC baseline counts (4 roles, 21 permissions, 40 role-permission grants). It creates only temporary session tables and does not alter application data or schema objects. A successful run prints a `PASS` summary; any missing or unvalidated required constraint raises an exception.

## Transaction invariants not fully enforced by declarative DDL

The following remain transaction/application responsibilities:

- Purchase-order creation stores the authenticated creator; approval must atomically update `purchase_orders.status` / `updated_at`, insert the approval decision, and add an audit event. The creator/approver separation is enforced in the service transaction.
- Posting a goods receipt must atomically persist the receipt state, receipt items, inventory movement(s), inventory-balance upsert(s), and purchase-order status update.
- A retry with the same `(operation, idempotency_key)` must compare request hashes and replay a prior completed response or reject a mismatched request. Uniqueness prevents duplicate idempotency rows; it does not alone prevent duplicate business execution.
- Stock must not become negative as a result of an issue or adjustment. The row-level balance CHECK prevents a negative stored balance, but concurrent updates still require correct locking/transaction behavior.

Keep each workflow's validations and dependent writes on one database connection and in one transaction. The full raw-SQL transaction exercises remain in `database/sql-practice/017_transactions.sql` as reference material.
