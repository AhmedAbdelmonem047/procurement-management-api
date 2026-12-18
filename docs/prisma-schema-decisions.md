# Prisma schema decisions

## Scope

`prisma/schema.prisma` is the application data model and source of truth for the NestJS API. The
files under `database/sql-practice/` are retained as the SQL learning history;
they are not a second schema to apply on top of Prisma migrations. From the
first application migration onward, Prisma migrations are the schema source
of truth.

## Model groups

- Authentication and RBAC: `User`, `Role`, `Permission`, `UserRole`,
  `RolePermission`, and `RefreshSession`.
- Supplier and catalogue: `Supplier`, `SupplierContact`, `Product`,
  `Category`, and `SupplierProduct`.
- Procurement: `PurchaseRequisition`, `PurchaseRequisitionItem`,
  `PurchaseOrder`, `PurchaseOrderItem`, and `Approval`.
- Receiving and inventory: `GoodsReceipt`, `GoodsReceiptItem`,
  `InventoryMovement`, and `InventoryBalance`.
- Request integrity and traceability: `IdempotencyRecord` and `AuditLog`.

## Important relationship decisions

- `UserRole` and `RolePermission` are explicit join models with composite
  primary keys. They are not implicit Prisma many-to-many relations.
- `PurchaseOrderItem` keeps `purchaseRequisitionId` and `supplierId` as
  controlled duplicated context. Composite relations validate that the item
  belongs to the order's requisition, matches the supplier, and references a
  supplier offer for the same product. `unitPrice` remains the order-line
  historical price snapshot.
- `Approval` maps to the SQL-practice `purchase_order_approvals` table so the
  existing approval-history terminology and data shape remain consistent.
- `GoodsReceiptItem` includes `purchaseOrderId` so its composite relations
  validate both the receipt header context and the exact purchase-order line.
- `InventoryBalance` uses `productId` as both its primary key and FK, matching
  the existing single-stock-pool, one-balance-per-product design.
- `InventoryMovement.goodsReceiptItemId` is represented as a nullable single-column
  Prisma relation because Prisma requires the scalar fields participating in an
  optional relation to have matching optionality. The first migration must also
  add the stronger SQL composite FK `(goods_receipt_item_id, product_id)` to
  `(goods_receipt_items.id, product_id)`; that is what prevents a receipt
  movement from referencing a different product from its receipt item.
- `IdempotencyRecord` intentionally has no business-table or user FK. Its
  operation/key uniqueness and expiry index mirror the SQL-practice design.
- `AuditLog.entityId` is a string rather than an FK because an audit event may
  refer to records from different domain tables. `actorId` is nullable and uses
  `SET NULL` so deleting a user does not delete historical audit events.
- `SupplierContact` normalizes the old single `contact_email` and
  `contact_phone` values into multiple contacts per supplier. The application
  schema therefore stores these values on `supplier_contacts`, not duplicated
  on `suppliers`.

## Rules requiring SQL CHECK constraints

Prisma's model schema captures fields, relations, primary keys, unique keys,
and indexes, but does not declare PostgreSQL `CHECK` constraints. The first
Prisma migration must add SQL checks for the rules already practiced in the
SQL scripts, plus the new-model checks below. Do not consider these rules
covered merely because `prisma validate` succeeds.

- Non-blank user email/password hash, role name, permission code, supplier
  name/contact name, category name, product SKU/name, supplier SKU, audit
  action/entity type/entity ID, and idempotency operation/key.
- Non-negative product price, non-negative inventory balance, positive
  supplier-offer price, requisition/order-line quantities and prices.
- Allowed values for requisition, purchase-order, approval, receipt,
  inventory-movement, and idempotency statuses/types.
- Goods-receipt accepted/rejected quantities are non-negative and their sum is
  positive; posted receipts have `postedAt`, unposted/cancelled receipts do not,
  and `postedAt >= receivedAt`.
- Inventory movement type/sign/receipt-reference consistency.
- Idempotency request hash format, response status range, completion-state
  consistency, and `expiresAt > createdAt`.
- At most one active primary supplier contact per supplier is enforced by the
  SQL-only partial unique index `uq_supplier_contacts_one_primary_per_supplier`
  in the initial migration. Contact create/update operations also serialize on
  the supplier row before replacing the primary contact.

Cross-row rules such as total received quantity not exceeding an order line,
ledger/balance reconciliation, and atomic receipt posting remain transaction
workflow responsibilities as documented in `docs/erd.md` and
`database/sql-practice/016_receiving_inventory.sql`.

## Schema and migration boundaries

The Prisma model describes the application's tables, relations, indexes, and
unique constraints. Creating or changing a model does not itself reset a
database, seed records, or modify `.env`. Generate and review migrations as a
separate operation. Apply destructive database setup only to the disposable
local development database after backing it up and verifying its target.
