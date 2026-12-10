# Procurement SQL Foundation — Entity Relationship Diagram

This ERD reflects the PostgreSQL SQL-practice schema through D22, including the receiving and inventory tables added in `016_receiving_inventory.sql`. It records the declared primary keys, foreign keys, unique constraints, checks, cardinalities, and the transaction boundaries practiced in `017_transactions.sql`.

This is the learning-stage raw-SQL foundation, not yet the final production/Prisma schema. Cross-row workflow rules that are not expressible by the current declarative constraints are identified separately below.

## Entity relationship diagram

```mermaid
erDiagram
    USERS ||--o{ PURCHASE_REQUISITIONS : submits
    USERS ||--o{ PURCHASE_ORDER_APPROVALS : decides
    USERS ||--o{ GOODS_RECEIPTS : records
    USERS o|--o{ INVENTORY_MOVEMENTS : performs

    CATEGORIES ||--o{ PRODUCTS : classifies

    SUPPLIERS ||--o{ SUPPLIER_PRODUCTS : offers
    PRODUCTS ||--o{ SUPPLIER_PRODUCTS : has_offers

    PURCHASE_REQUISITIONS ||--o{ PURCHASE_REQUISITION_ITEMS : contains
    PRODUCTS ||--o{ PURCHASE_REQUISITION_ITEMS : requested_as

    PURCHASE_REQUISITIONS ||--o{ PURCHASE_ORDERS : results_in
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives

    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_ITEMS : contains
    PURCHASE_REQUISITION_ITEMS ||--o{ PURCHASE_ORDER_ITEMS : fulfils
    SUPPLIER_PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : validates_supplier_offer
    PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : identifies

    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_APPROVALS : has_decisions

    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : has_receipts
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_ITEMS : contains
    PURCHASE_ORDER_ITEMS ||--o{ GOODS_RECEIPT_ITEMS : received_against

    PRODUCTS ||--o| INVENTORY_BALANCES : has_current_balance
    PRODUCTS ||--o{ INVENTORY_MOVEMENTS : has_movements
    GOODS_RECEIPT_ITEMS o|--o| INVENTORY_MOVEMENTS : may_create_receipt_movement

    USERS {
        BIGINT id PK
        VARCHAR email UK
        VARCHAR password_hash
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }

    SUPPLIERS {
        BIGINT id PK
        VARCHAR name
        VARCHAR contact_email
        VARCHAR contact_phone
        BOOLEAN is_active
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }

    CATEGORIES {
        BIGINT id PK
        VARCHAR name UK
        TEXT description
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
        BIGINT goods_receipt_item_id FK "nullable; unique"
        BIGINT performed_by FK "nullable"
        TIMESTAMPTZ movement_at
        TEXT reference_note
    }

    INVENTORY_BALANCES {
        BIGINT product_id PK "FK to PRODUCTS(id)"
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
```

`idempotency_records` is intentionally shown as a standalone entity: the current DDL gives it no foreign keys to a purchase order, receipt, user, or other business table. Its operation-scoped unique key connects an API request to its replay record at the application/workflow level, not through a relational FK.

## Cardinality and optionality

Every non-optional child relationship below is one-to-many from the referenced parent to the referencing child. The FK columns required by a child relationship are `NOT NULL` unless explicitly described as nullable.

- A user can submit many requisitions and record many purchase-order approval decisions. Each requisition has exactly one requester; each approval decision has exactly one approver.
- A category can classify many products; each product belongs to exactly one category.
- Suppliers and products are many-to-many through `supplier_products`. Each supplier-product offer belongs to exactly one supplier and one product. `(supplier_id, product_id)` is unique, so a supplier has at most one offer row for a given product.
- A requisition can have zero or many item rows; each item references exactly one requisition and one product. A product can appear on many requisitions, but only once within a given requisition.
- A requisition can produce zero or many purchase orders, including orders to different suppliers. Each purchase order belongs to exactly one requisition and one supplier.
- A purchase order can contain zero or many order lines. Each line is tied to a requisition item and a supplier offer for the same product.
- A purchase order can have zero or many approval-decision rows. Each decision belongs to exactly one order and one user. Repeated decisions by the same approver on the same order are allowed; the table records completed decisions only.
- A purchase order can have zero or many goods receipts (for partial deliveries). Each receipt belongs to exactly one purchase order and has exactly one receiving user.
- A goods receipt can have zero or many receipt-item rows under the current DDL; each receipt item belongs to exactly one receipt. The composite FKs ensure its `purchase_order_id` matches the receipt header and its `(purchase_order_id, product_id)` identifies a real line on that exact purchase order.
- A purchase-order line can be referenced by zero or many receipt-item rows across multiple receipts. This is the relationship that supports partial deliveries.
- A product can have zero or one inventory-balance row. If present, that row is keyed by `product_id` and belongs to exactly one product. This schema models one stock pool per product; it does not yet model warehouses or locations.
- A product can have zero or many inventory movements. Each movement belongs to exactly one product. `performed_by` is nullable: a movement may have no recorded user, while a user may be associated with many movements.
- A goods-receipt item can have zero or one linked inventory movement because `goods_receipt_item_id` is nullable and unique. A `receipt` movement must reference a receipt item; `issue` and `adjustment` movements must not. A receipt line with zero accepted quantity does not need a stock-in movement.
- `idempotency_records` has no relational cardinality to the business entities because it declares no FKs. `(operation, idempotency_key)` uniquely identifies a request within an operation scope.

## Key and integrity constraints

| Table                        | Primary / unique keys                                                            | Important checks and foreign-key rules                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                      | `PK(id)`; `UNIQUE(email)`                                                        | `email` and `password_hash` are required and nonblank. `is_active` and timestamps are required.                                                                                                                                                                                                                                                                                               |
| `suppliers`                  | `PK(id)`                                                                         | `name` is required and nonblank. `contact_email` and `contact_phone` are nullable. `is_active` and timestamps are required.                                                                                                                                                                                                                                                                   |
| `categories`                 | `PK(id)`; `UNIQUE(name)`                                                         | `name` is required and nonblank; `description` is nullable.                                                                                                                                                                                                                                                                                                                                   |
| `products`                   | `PK(id)`; `UNIQUE(sku)`                                                          | `sku` and `name` are required and nonblank; `unit_price >= 0`; `category_id` is required. Category FK: `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                                                                                                                |
| `supplier_products`          | `PK(id)`; `UNIQUE(supplier_id, product_id)`; `UNIQUE(supplier_id, supplier_sku)` | `supplier_sku` is required and nonblank; `unit_price > 0`. Both FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                                                                                                                                               |
| `purchase_requisitions`      | `PK(id)`                                                                         | `requester_id` references `users(id)`; status is one of `draft`, `submitted`, `approved`, `rejected`, `cancelled`. Requester FK uses `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                                                                                  |
| `purchase_requisition_items` | `PK(id)`; `UNIQUE(purchase_requisition_id, product_id)`                          | `quantity > 0`. Requisition FK uses `ON UPDATE CASCADE ON DELETE CASCADE`; product FK uses `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                                                                                                                            |
| `purchase_orders`            | `PK(id)`; `UNIQUE(id, purchase_requisition_id, supplier_id)`                     | `purchase_requisition_id` and `supplier_id` are required FKs. Status is one of `draft`, `pending_approval`, `approved`, `rejected`, `issued`, `partially_received`, `received`, `cancelled`. Both FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`. The three-column unique key is the target of the order-line context FK.                                                                     |
| `purchase_order_items`       | `PK(id)`; `UNIQUE(purchase_order_id, product_id)`                                | `quantity > 0`; `unit_price > 0`. See the composite-FK rules below.                                                                                                                                                                                                                                                                                                                           |
| `purchase_order_approvals`   | `PK(id)`                                                                         | Status is `approved` or `rejected`. Order and approver FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`. There is deliberately no unique constraint on `(purchase_order_id, approver_id)`, preserving repeated decision history.                                                                                                                                                                |
| `goods_receipts`             | `PK(id)`; `UNIQUE(id, purchase_order_id)`                                        | `purchase_order_id` and `received_by` are required. Status is `draft`, `posted`, or `cancelled`. Delivery reference is nullable but nonblank when supplied. A posted receipt requires `posted_at`; draft/cancelled receipts require it to be null; `posted_at >= received_at`. Both FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                           |
| `goods_receipt_items`        | `PK(id)`; `UNIQUE(goods_receipt_id, product_id)`; `UNIQUE(id, product_id)`       | Accepted and rejected quantities must both be nonnegative, and their sum must be positive. Composite FKs enforce receipt-header context and an existing purchase-order product line. Both use `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                         |
| `inventory_movements`        | `PK(id)`; `UNIQUE(goods_receipt_item_id)` (nullable)                             | `product_id` is required. Receipt movements require a positive `quantity_delta` and a receipt-item reference; issue movements require a negative delta and no receipt-item reference; adjustments require a nonzero delta and no receipt-item reference. Product and receipt-item FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`; `performed_by` uses `ON UPDATE CASCADE ON DELETE SET NULL`. |
| `inventory_balances`         | `PK(product_id)`                                                                 | One row per product; `quantity_on_hand >= 0`. Product FK uses `ON UPDATE CASCADE ON DELETE RESTRICT`.                                                                                                                                                                                                                                                                                         |
| `idempotency_records`        | `PK(id)`; `UNIQUE(operation, idempotency_key)`                                   | Operation/key must be nonblank; request hash must be 64 lowercase hexadecimal characters; status is `processing`, `completed`, or `failed`; optional response code must be 100–599. Processing rows have no response code/completion time; completed/failed rows require both. `expires_at > created_at`. No FKs are declared.                                                                |

### Composite foreign keys on `purchase_order_items`

These are central integrity rules and should remain visible in the ERD:

1. `(purchase_order_id, purchase_requisition_id, supplier_id)` references `purchase_orders(id, purchase_requisition_id, supplier_id)`. This ensures the line's requisition and supplier match its order header. The parent three-column key is explicitly declared `UNIQUE`.
2. `(purchase_requisition_id, product_id)` references `purchase_requisition_items(purchase_requisition_id, product_id)`. This ensures the product is present on the source requisition. The target pair is explicitly declared `UNIQUE`.
3. `(supplier_id, product_id)` references `supplier_products(supplier_id, product_id)`. This ensures the selected supplier offers the product. The target pair is explicitly declared `UNIQUE`.
4. `product_id` also has a direct FK to `products(id)`.

For the three-column order-context FK, deleting the parent purchase order cascades to its order items. The requisition-item, supplier-product, and direct product FKs use `ON UPDATE CASCADE ON DELETE RESTRICT`.

### Composite foreign keys on receiving and inventory tables

These keys ensure receipt lines and movements cannot silently drift away from their purchase-order/product context:

1. `goods_receipts(id, purchase_order_id)` is unique. `goods_receipt_items(goods_receipt_id, purchase_order_id)` references that pair, ensuring the line's purchase-order ID matches its receipt header.
2. `purchase_order_items(purchase_order_id, product_id)` is unique. `goods_receipt_items(purchase_order_id, product_id)` references that pair, ensuring the received product is a line on that exact purchase order.
3. `goods_receipt_items(id, product_id)` is unique. `inventory_movements(goods_receipt_item_id, product_id)` references that pair, ensuring a receipt movement's product matches its receipt line. Since `goods_receipt_item_id` is nullable, issue and adjustment movements can have no receipt-line reference.
4. `inventory_balances.product_id` is both its primary key and a foreign key to `products(id)`, enforcing at most one current balance row per product.

All four receiving/inventory composite or direct FKs use the update/delete actions listed in the table above. In particular, receipt headers, receipt lines, purchase-order lines, products, and referenced users cannot be deleted while protected by their required `RESTRICT` relationships. `inventory_movements.performed_by` is the exception: deleting the user sets that nullable actor reference to `NULL`.

## Important modelling notes

- `products.unit_price` is a product-level/reference price; `supplier_products.unit_price` is the supplier's current offer price; `purchase_order_items.unit_price` is the agreed price snapshot captured for that order line. They are different business facts.
- `purchase_order_items.purchase_requisition_id` and `supplier_id` intentionally repeat context already available from the purchase-order header. They are controlled duplicated columns used by the composite FK; they must match the header and must not be independently changed by application code.
- `purchase_requisition_items.quantity` is requested quantity; `purchase_order_items.quantity` is ordered quantity. A requisition can be split across suppliers or purchase orders.
- `goods_receipt_items.quantity_accepted` and `quantity_rejected` record the delivered outcome for an order line. Both quantities count toward the quantity accounted for on the purchase-order line, but only the accepted quantity increases stock.
- `inventory_movements` is the stock ledger. `inventory_balances` is the current per-product balance maintained from ledger movements. They are not interchangeable: the balance must reconcile with the sum of the product's movement deltas.
- `idempotency_records` is request-processing metadata, not a business document. The current schema intentionally has no FK from an idempotency row to a receipt or purchase order.
- Line totals and order totals are derived (`quantity * unit_price`, then summed); they are not stored as columns in this schema.
- The current schema does not enforce the cross-row rule that the sum of ordered quantities cannot exceed the requested quantity. That remains an application/workflow rule to enforce and test.
- The current schema also does not enforce by declarative constraints that cumulative accepted plus rejected quantities across receipts cannot exceed an order-line quantity, that each accepted receipt quantity has exactly one matching receipt movement, or that `inventory_balances` equals the ledger sum. These rules must be kept consistent by the transactional workflow (or later database procedures/triggers).
- Approval rows represent completed decisions only. A pending order remains represented by `purchase_orders.status = 'pending_approval'`; no pending approval row is required.

## Transaction boundaries and atomic write sets

The examples in `database/sql-practice/017_transactions.sql` demonstrate that a business operation must be committed as one unit, not as independent commits per table. A failure in any required write must roll back every other write in that operation. The row locks and validation queries described below are reads/locks, not additional writes.

### 1. Purchase-order approval

**Transaction boundary:** from the `BEGIN` that starts the approval decision through the `COMMIT` after both the order status and decision history are persisted.

1. Lock the target `purchase_orders` row with `SELECT ... FOR UPDATE` before checking or changing its pending state. This prevents concurrent approval attempts from deciding against a stale status.
2. Update `purchase_orders.status` and `purchase_orders.updated_at` (for example, `pending_approval` to `approved`).
3. Insert the completed decision into `purchase_order_approvals` with the order ID, approver ID, decision status, and decision timestamp.
4. Commit only after both writes succeed.

**Writes that must succeed or roll back together:**

- The `purchase_orders` row update (`status`, `updated_at`).
- The corresponding `purchase_order_approvals` insert.

If either the status update or the approval-history insert fails, the transaction must roll back. Otherwise the database could show an approved order without its approval record, or an approval record without the matching order state.

The rollback exercise also demonstrates a second decision round. Its temporary `purchase_orders` update to `pending_approval`, `purchase_order_approvals` insert with `rejected`, and final `purchase_orders` update to `rejected` are all inside the same transaction. `ROLLBACK` must undo all three writes: the previously committed `approved` order status and approval row remain, while the temporary rejection row disappears.

### 2. Goods receipt and stock update

**Transaction boundary:** from the `BEGIN` before locking the relevant purchase-order line(s) through the `COMMIT` after the receipt is posted, the inventory balance is updated, the purchase-order status is refreshed, and the idempotency response is completed.

1. Lock the affected `purchase_order_items` row(s) with `SELECT ... FOR UPDATE` before calculating remaining quantity. Every receipt writer for the same order line must take the same lock before checking existing receipts. This serializes competing partial-receipt attempts.
2. Validate the outstanding quantity against prior non-cancelled receipts. The cumulative `quantity_accepted + quantity_rejected` must not exceed the ordered quantity.
3. Insert the `idempotency_records` row in `processing` state using `(operation, idempotency_key)` and the request hash. The unique key permits only one record per operation/key. On a conflict, application logic must read the existing row, compare the request hash, and avoid re-running a completed request; `ON CONFLICT DO NOTHING` by itself is not a complete idempotency implementation.
4. Insert the `goods_receipts` header in `draft` state.
5. Insert the related `goods_receipt_items` rows with accepted and rejected quantities. The composite FKs ensure each item belongs to the correct receipt/order and matches an actual purchase-order product line.
6. Insert one `inventory_movements` row for each positive accepted quantity, using `movement_type = 'receipt'` and `quantity_delta = quantity_accepted`. Rejected quantity does not create an inventory movement. `UNIQUE(goods_receipt_item_id)` is a second layer against recording the same receipt line twice.
7. Insert or increment the product's `inventory_balances` row from the newly inserted movement(s). Only newly inserted movement rows should contribute to the increment; a replayed/duplicate movement must not increment the balance again.
8. Update the `goods_receipts` header from `draft` to `posted`, setting `posted_at` and `updated_at`, only after the matching inventory movement(s) have been created.
9. Recalculate and update `purchase_orders.status` and `updated_at` from posted receipt quantities (`partially_received` or `received`). In this calculation, accepted plus rejected quantity counts toward completing the order line.
10. Update the same `idempotency_records` row from `processing` to `completed`, storing the response status/body and `completed_at`.
11. Commit only after every required write has succeeded and the final state has been checked.

**Writes that must succeed or roll back together:**

- `idempotency_records`: insert the request record, then update it to the completed response.
- `goods_receipts`: insert the draft header, then update it to `posted` with its posting timestamp.
- `goods_receipt_items`: insert every receipt line.
- `inventory_movements`: insert the accepted-quantity stock movement(s).
- `inventory_balances`: insert or increment the affected product balance(s).
- `purchase_orders`: update the order status and timestamp derived from the posted receipts.

These writes form one atomic goods-receipt/stock-posting operation. If any required write fails, roll back the whole set. The database must not retain a receipt without its lines, a posted receipt without its accepted-quantity movement, a movement without the corresponding balance update, a stale purchase-order status, or a completed idempotency response for an operation whose business writes did not commit.

**Important quantity distinction:** accepted quantity increases inventory; rejected quantity does not. Both accepted and rejected quantities count toward the purchase-order line's received/accounted quantity and therefore affect whether the order is partially or fully received.

### Transaction invariants not fully enforced by DDL

The foreign keys, unique constraints, and checks prevent many invalid references and row-level values, but they do not enforce every cross-row workflow invariant. The transaction/application layer must enforce all of the following:

- Cumulative accepted plus rejected quantity across non-cancelled receipts for a purchase-order product line does not exceed the ordered quantity.
- A receipt line with accepted quantity greater than zero gets one matching receipt movement whose `quantity_delta` equals that accepted quantity; a receipt line with zero accepted quantity gets no positive stock-in movement.
- Inventory balance changes only when a new movement is inserted, and each product's `inventory_balances.quantity_on_hand` reconciles to the sum of its `inventory_movements.quantity_delta` values (subject to the initial-balance policy).
- The receipt is posted only after its corresponding inventory movement(s) and balance update succeed.
- The purchase-order status is derived from posted receipts, not unposted drafts or cancelled receipts.
- The idempotency record's request hash must match on retries for the same `(operation, idempotency_key)`. Application logic must detect an existing key and either replay its completed response or reject a mismatched request; the unique constraint alone prevents duplicate records, not duplicate business execution.

Keep the lock, validations, receipt writes, inventory writes, order-status update, and idempotency completion on the same database connection and in the same transaction. Do not split this workflow into separate per-table commits.

## Source of truth

The ERD and transaction notes are based on the raw-SQL practice files:

- `database/sql-practice/001_core_tables.sql`
- `database/sql-practice/002_constraints.sql`
- `database/sql-practice/006_supplier_products.sql`
- `database/sql-practice/008_purchase_requisitions.sql`
- `database/sql-practice/009_purchase_orders.sql`
- `database/sql-practice/010_purchase_order_approvals.sql`
- `database/sql-practice/014_procurement_workflow_seed.sql`
- `database/sql-practice/016_receiving_inventory.sql`
- `database/sql-practice/017_transactions.sql`
- `docs/normalization-decisions.md`
