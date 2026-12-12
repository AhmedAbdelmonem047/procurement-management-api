-- SQL-only PostgreSQL constraints for the initial Prisma migration.
-- Prisma Schema Language does not represent CHECK constraints or partial indexes.
-- Keep this file appended to the generated 0_init migration; do not run it as a
-- separate script against an already-created database.

-- Authentication, roles, and permissions.
ALTER TABLE "users"
  ADD CONSTRAINT "chk_users_email_not_blank" CHECK (BTRIM("email") <> ''),
  ADD CONSTRAINT "chk_users_password_hash_not_blank" CHECK (BTRIM("password_hash") <> '');

ALTER TABLE "roles"
  ADD CONSTRAINT "chk_roles_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE "permissions"
  ADD CONSTRAINT "chk_permissions_code_not_blank" CHECK (BTRIM("code") <> '');

ALTER TABLE "refresh_sessions"
  ADD CONSTRAINT "chk_refresh_sessions_token_hash_not_blank" CHECK (BTRIM("token_hash") <> ''),
  ADD CONSTRAINT "chk_refresh_sessions_expiry_after_creation" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "chk_refresh_sessions_not_replaced_by_self" CHECK ("replaced_by_session_id" IS NULL OR "replaced_by_session_id" <> "id");

-- Suppliers and catalogue.
ALTER TABLE "suppliers"
  ADD CONSTRAINT "chk_suppliers_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE "supplier_contacts"
  ADD CONSTRAINT "chk_supplier_contacts_name_not_blank" CHECK (BTRIM("name") <> ''),
  ADD CONSTRAINT "chk_supplier_contacts_email_not_blank" CHECK ("email" IS NULL OR BTRIM("email") <> ''),
  ADD CONSTRAINT "chk_supplier_contacts_phone_not_blank" CHECK ("phone" IS NULL OR BTRIM("phone") <> '');

-- At most one active primary contact per supplier.
CREATE UNIQUE INDEX "uq_supplier_contacts_one_primary_per_supplier"
  ON "supplier_contacts" ("supplier_id")
  WHERE "is_primary" = TRUE AND "is_active" = TRUE;

ALTER TABLE "categories"
  ADD CONSTRAINT "chk_categories_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE "products"
  ADD CONSTRAINT "chk_products_sku_not_blank" CHECK (BTRIM("sku") <> ''),
  ADD CONSTRAINT "chk_products_name_not_blank" CHECK (BTRIM("name") <> ''),
  ADD CONSTRAINT "chk_products_unit_price_non_negative" CHECK ("unit_price" >= 0);

ALTER TABLE "supplier_products"
  ADD CONSTRAINT "chk_supplier_products_sku_not_blank" CHECK (BTRIM("supplier_sku") <> ''),
  ADD CONSTRAINT "chk_supplier_products_unit_price_positive" CHECK ("unit_price" > 0);

-- Requisition and purchase-order workflow.
ALTER TABLE "purchase_requisitions"
  ADD CONSTRAINT "chk_purchase_requisitions_status"
  CHECK ("status" IN ('draft', 'submitted', 'approved', 'rejected', 'cancelled'));

ALTER TABLE "purchase_requisition_items"
  ADD CONSTRAINT "chk_purchase_requisition_items_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "chk_purchase_orders_status"
  CHECK ("status" IN ('draft', 'pending_approval', 'approved', 'rejected', 'issued', 'partially_received', 'received', 'cancelled'));

ALTER TABLE "purchase_order_items"
  ADD CONSTRAINT "chk_purchase_order_items_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "chk_purchase_order_items_unit_price_positive" CHECK ("unit_price" > 0);

ALTER TABLE "purchase_order_approvals"
  ADD CONSTRAINT "chk_purchase_order_approvals_status" CHECK ("status" IN ('approved', 'rejected'));

-- Receiving and inventory.
ALTER TABLE "goods_receipts"
  ADD CONSTRAINT "chk_goods_receipts_status" CHECK ("status" IN ('draft', 'posted', 'cancelled')),
  ADD CONSTRAINT "chk_goods_receipts_delivery_reference_not_blank" CHECK ("supplier_delivery_reference" IS NULL OR BTRIM("supplier_delivery_reference") <> ''),
  ADD CONSTRAINT "chk_goods_receipts_posted_at" CHECK (("status" = 'posted' AND "posted_at" IS NOT NULL) OR ("status" IN ('draft', 'cancelled') AND "posted_at" IS NULL)),
  ADD CONSTRAINT "chk_goods_receipts_posted_after_received" CHECK ("posted_at" IS NULL OR "posted_at" >= "received_at");

ALTER TABLE "goods_receipt_items"
  ADD CONSTRAINT "chk_goods_receipt_items_quantity_non_negative" CHECK ("quantity_accepted" >= 0 AND "quantity_rejected" >= 0),
  ADD CONSTRAINT "chk_goods_receipt_items_quantity_received_positive" CHECK ("quantity_accepted" + "quantity_rejected" > 0);

ALTER TABLE "inventory_balances"
  ADD CONSTRAINT "chk_inventory_balances_quantity_non_negative" CHECK ("quantity_on_hand" >= 0);

ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "chk_inventory_movements_type_and_quantity"
  CHECK (
    ("movement_type" = 'receipt' AND "quantity_delta" > 0 AND "goods_receipt_item_id" IS NOT NULL)
    OR ("movement_type" = 'issue' AND "quantity_delta" < 0 AND "goods_receipt_item_id" IS NULL)
    OR ("movement_type" = 'adjustment' AND "quantity_delta" <> 0 AND "goods_receipt_item_id" IS NULL)
  );

-- Strengthen the Prisma-compatible optional receipt-item FK by ensuring that
-- the movement product is the same product recorded on that receipt line.
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "fk_inventory_movements_receipt_item_product"
  FOREIGN KEY ("goods_receipt_item_id", "product_id")
  REFERENCES "goods_receipt_items" ("id", "product_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Idempotency lifecycle and response integrity.
ALTER TABLE "idempotency_records"
  ADD CONSTRAINT "chk_idempotency_records_operation_not_blank" CHECK (BTRIM("operation") <> ''),
  ADD CONSTRAINT "chk_idempotency_records_key_not_blank" CHECK (BTRIM("idempotency_key") <> ''),
  ADD CONSTRAINT "chk_idempotency_records_request_hash" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "chk_idempotency_records_status" CHECK ("status" IN ('processing', 'completed', 'failed')),
  ADD CONSTRAINT "chk_idempotency_records_response_status_code" CHECK ("response_status_code" IS NULL OR "response_status_code" BETWEEN 100 AND 599),
  ADD CONSTRAINT "chk_idempotency_records_completion" CHECK (
    ("status" = 'processing' AND "response_status_code" IS NULL AND "completed_at" IS NULL)
    OR ("status" IN ('completed', 'failed') AND "response_status_code" IS NOT NULL AND "completed_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "chk_idempotency_records_expiry" CHECK ("expires_at" > "created_at");

-- Audit events must have a meaningful action and entity reference.
ALTER TABLE "audit_logs"
  ADD CONSTRAINT "chk_audit_logs_action_not_blank" CHECK (BTRIM("action") <> ''),
  ADD CONSTRAINT "chk_audit_logs_entity_type_not_blank" CHECK (BTRIM("entity_type") <> ''),
  ADD CONSTRAINT "chk_audit_logs_entity_id_not_blank" CHECK (BTRIM("entity_id") <> '');
