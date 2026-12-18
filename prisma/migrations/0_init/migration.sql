-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
  "id" BIGSERIAL NOT NULL,
  "email" VARCHAR(254) NOT NULL,
  "password_hash" VARCHAR(255) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_users" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
  "id" BIGSERIAL NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_roles" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
  "id" BIGSERIAL NOT NULL,
  "code" VARCHAR(120) NOT NULL,
  "description" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_permissions" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
  "user_id" BIGINT NOT NULL,
  "role_id" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_user_roles" PRIMARY KEY ("user_id", "role_id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
  "role_id" BIGINT NOT NULL,
  "permission_id" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_role_permissions" PRIMARY KEY ("role_id", "permission_id")
);

-- CreateTable
CREATE TABLE "refresh_sessions" (
  "id" BIGSERIAL NOT NULL,
  "user_id" BIGINT NOT NULL,
  "token_hash" VARCHAR(255) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "replaced_by_session_id" BIGINT,
  "user_agent" VARCHAR(512),
  "ip_address" INET,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_refresh_sessions" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
  "id" BIGSERIAL NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_suppliers" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_contacts" (
  "id" BIGSERIAL NOT NULL,
  "supplier_id" BIGINT NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "email" VARCHAR(254),
  "phone" VARCHAR(30),
  "job_title" VARCHAR(100),
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_supplier_contacts" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
  "id" BIGSERIAL NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "description" TEXT,
  CONSTRAINT "pk_categories" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
  "id" BIGSERIAL NOT NULL,
  "sku" VARCHAR(64) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "category_id" BIGINT NOT NULL,
  "unit_price" DECIMAL(12, 2) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_products" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_products" (
  "id" BIGSERIAL NOT NULL,
  "supplier_id" BIGINT NOT NULL,
  "product_id" BIGINT NOT NULL,
  "supplier_sku" VARCHAR(64) NOT NULL,
  "unit_price" DECIMAL(12, 2) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_supplier_products" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_requisitions" (
  "id" BIGSERIAL NOT NULL,
  "requester_id" BIGINT NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'draft',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_purchase_requisitions" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_requisition_items" (
  "id" BIGSERIAL NOT NULL,
  "purchase_requisition_id" BIGINT NOT NULL,
  "product_id" BIGINT NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "pk_purchase_requisition_items" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
  "id" BIGSERIAL NOT NULL,
  "purchase_requisition_id" BIGINT NOT NULL,
  "supplier_id" BIGINT NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'draft',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_purchase_orders" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_items" (
  "id" BIGSERIAL NOT NULL,
  "purchase_order_id" BIGINT NOT NULL,
  "purchase_requisition_id" BIGINT NOT NULL,
  "supplier_id" BIGINT NOT NULL,
  "product_id" BIGINT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unit_price" DECIMAL(12, 2) NOT NULL,
  CONSTRAINT "pk_purchase_order_items" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_approvals" (
  "id" BIGSERIAL NOT NULL,
  "purchase_order_id" BIGINT NOT NULL,
  "approver_id" BIGINT NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_purchase_order_approvals" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipts" (
  "id" BIGSERIAL NOT NULL,
  "purchase_order_id" BIGINT NOT NULL,
  "received_by" BIGINT NOT NULL,
  "supplier_delivery_reference" VARCHAR(100),
  "status" VARCHAR(20) NOT NULL DEFAULT 'draft',
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "posted_at" TIMESTAMPTZ(6),
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_goods_receipts" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_items" (
  "id" BIGSERIAL NOT NULL,
  "goods_receipt_id" BIGINT NOT NULL,
  "purchase_order_id" BIGINT NOT NULL,
  "product_id" BIGINT NOT NULL,
  "quantity_accepted" INTEGER NOT NULL DEFAULT 0,
  "quantity_rejected" INTEGER NOT NULL DEFAULT 0,
  "notes" TEXT,
  CONSTRAINT "pk_goods_receipt_items" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_balances" (
  "product_id" BIGINT NOT NULL,
  "quantity_on_hand" BIGINT NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_inventory_balances" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "inventory_movements" (
  "id" BIGSERIAL NOT NULL,
  "product_id" BIGINT NOT NULL,
  "movement_type" VARCHAR(20) NOT NULL,
  "quantity_delta" BIGINT NOT NULL,
  "goods_receipt_item_id" BIGINT,
  "performed_by" BIGINT,
  "movement_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reference_note" TEXT,
  CONSTRAINT "pk_inventory_movements" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
  "id" BIGSERIAL NOT NULL,
  "operation" VARCHAR(100) NOT NULL,
  "idempotency_key" VARCHAR(255) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'processing',
  "response_status_code" SMALLINT,
  "response_body" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "pk_idempotency_records" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
  "id" BIGSERIAL NOT NULL,
  "actor_id" BIGINT,
  "action" VARCHAR(120) NOT NULL,
  "entity_type" VARCHAR(100) NOT NULL,
  "entity_id" VARCHAR(100) NOT NULL,
  "old_values" JSONB,
  "new_values" JSONB,
  "metadata" JSONB,
  "ip_address" INET,
  "user_agent" VARCHAR(512),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_audit_logs" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_users_email" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "uq_roles_name" ON "roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "uq_permissions_code" ON "permissions"("code");

-- CreateIndex
CREATE INDEX "idx_user_roles_role_id" ON "user_roles"("role_id");

-- CreateIndex
CREATE INDEX "idx_role_permissions_permission_id" ON "role_permissions"("permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_refresh_sessions_token_hash" ON "refresh_sessions"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "uq_refresh_sessions_replaced_by_session_id" ON "refresh_sessions"("replaced_by_session_id");

-- CreateIndex
CREATE INDEX "idx_refresh_sessions_user_expires_at" ON "refresh_sessions"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "idx_refresh_sessions_user_revoked_at" ON "refresh_sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "idx_supplier_contacts_supplier_id" ON "supplier_contacts"("supplier_id");

-- CreateIndex
CREATE INDEX "idx_supplier_contacts_supplier_primary" ON "supplier_contacts"("supplier_id", "is_primary");

-- CreateIndex
CREATE UNIQUE INDEX "uq_categories_name" ON "categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "uq_products_sku" ON "products"("sku");

-- CreateIndex
CREATE INDEX "idx_products_category_id" ON "products"("category_id");

-- CreateIndex
CREATE INDEX "idx_supplier_products_product_id" ON "supplier_products"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_supplier_products_supplier_product" ON "supplier_products"("supplier_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_supplier_products_supplier_sku" ON "supplier_products"("supplier_id", "supplier_sku");

-- CreateIndex
CREATE INDEX "idx_purchase_requisitions_requester_id" ON "purchase_requisitions"("requester_id");

-- CreateIndex
CREATE INDEX "idx_purchase_requisitions_status" ON "purchase_requisitions"("status");

-- CreateIndex
CREATE INDEX "idx_purchase_requisition_items_product_id" ON "purchase_requisition_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_purchase_requisition_items_requisition_product" ON "purchase_requisition_items"("purchase_requisition_id", "product_id");

-- CreateIndex
CREATE INDEX "idx_purchase_orders_requisition_id" ON "purchase_orders"("purchase_requisition_id");

-- CreateIndex
CREATE INDEX "idx_purchase_orders_supplier_id" ON "purchase_orders"("supplier_id");

-- CreateIndex
CREATE INDEX "idx_purchase_orders_status" ON "purchase_orders"("status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_purchase_orders_id_requisition_supplier" ON "purchase_orders"("id", "purchase_requisition_id", "supplier_id");

-- CreateIndex
CREATE INDEX "idx_purchase_order_items_requisition_product" ON "purchase_order_items"("purchase_requisition_id", "product_id");

-- CreateIndex
CREATE INDEX "idx_purchase_order_items_supplier_product" ON "purchase_order_items"("supplier_id", "product_id");

-- CreateIndex
CREATE INDEX "idx_purchase_order_items_product_id" ON "purchase_order_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_purchase_order_items_order_product" ON "purchase_order_items"("purchase_order_id", "product_id");

-- CreateIndex
CREATE INDEX "idx_purchase_order_approvals_order_decided_at" ON "purchase_order_approvals"(
  "purchase_order_id",
  "decided_at" DESC,
  "id" DESC
);

-- CreateIndex
CREATE INDEX "idx_purchase_order_approvals_approver_id" ON "purchase_order_approvals"("approver_id");

-- CreateIndex
CREATE INDEX "idx_goods_receipts_purchase_order_received_at" ON "goods_receipts"(
  "purchase_order_id",
  "received_at" DESC,
  "id" DESC
);

-- CreateIndex
CREATE INDEX "idx_goods_receipts_received_by" ON "goods_receipts"("received_by");

-- CreateIndex
CREATE UNIQUE INDEX "uq_goods_receipts_id_purchase_order" ON "goods_receipts"("id", "purchase_order_id");

-- CreateIndex
CREATE INDEX "idx_goods_receipt_items_order_product" ON "goods_receipt_items"("purchase_order_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_goods_receipt_items_receipt_product" ON "goods_receipt_items"("goods_receipt_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_goods_receipt_items_id_product" ON "goods_receipt_items"("id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_inventory_movements_receipt_item" ON "inventory_movements"("goods_receipt_item_id");

-- CreateIndex
CREATE INDEX "idx_inventory_movements_product_movement_at" ON "inventory_movements"("product_id", "movement_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "idx_inventory_movements_performed_by" ON "inventory_movements"("performed_by");

-- CreateIndex
CREATE INDEX "idx_idempotency_records_expires_at" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_idempotency_records_operation_key" ON "idempotency_records"("operation", "idempotency_key");

-- CreateIndex
CREATE INDEX "idx_audit_logs_actor_created_at" ON "audit_logs"("actor_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_audit_logs_entity_created_at" ON "audit_logs"("entity_type", "entity_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_audit_logs_created_at" ON "audit_logs"("created_at" DESC);

-- AddForeignKey
ALTER TABLE
  "user_roles"
ADD
  CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "user_roles"
ADD
  CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "role_permissions"
ADD
  CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "role_permissions"
ADD
  CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "refresh_sessions"
ADD
  CONSTRAINT "refresh_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "refresh_sessions"
ADD
  CONSTRAINT "refresh_sessions_replaced_by_session_id_fkey" FOREIGN KEY ("replaced_by_session_id") REFERENCES "refresh_sessions"("id") ON DELETE
SET
  NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "supplier_contacts"
ADD
  CONSTRAINT "supplier_contacts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "products"
ADD
  CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "supplier_products"
ADD
  CONSTRAINT "supplier_products_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "supplier_products"
ADD
  CONSTRAINT "supplier_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_requisitions"
ADD
  CONSTRAINT "purchase_requisitions_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_requisition_items"
ADD
  CONSTRAINT "purchase_requisition_items_purchase_requisition_id_fkey" FOREIGN KEY ("purchase_requisition_id") REFERENCES "purchase_requisitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_requisition_items"
ADD
  CONSTRAINT "purchase_requisition_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_orders"
ADD
  CONSTRAINT "purchase_orders_purchase_requisition_id_fkey" FOREIGN KEY ("purchase_requisition_id") REFERENCES "purchase_requisitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_orders"
ADD
  CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_items"
ADD
  CONSTRAINT "purchase_order_items_purchase_order_id_purchase_requisitio_fkey" FOREIGN KEY (
    "purchase_order_id",
    "purchase_requisition_id",
    "supplier_id"
  ) REFERENCES "purchase_orders"("id", "purchase_requisition_id", "supplier_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_items"
ADD
  CONSTRAINT "purchase_order_items_purchase_requisition_id_product_id_fkey" FOREIGN KEY ("purchase_requisition_id", "product_id") REFERENCES "purchase_requisition_items"("purchase_requisition_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_items"
ADD
  CONSTRAINT "purchase_order_items_supplier_id_product_id_fkey" FOREIGN KEY ("supplier_id", "product_id") REFERENCES "supplier_products"("supplier_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_items"
ADD
  CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_approvals"
ADD
  CONSTRAINT "purchase_order_approvals_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "purchase_order_approvals"
ADD
  CONSTRAINT "purchase_order_approvals_approver_id_fkey" FOREIGN KEY ("approver_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "goods_receipts"
ADD
  CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "goods_receipts"
ADD
  CONSTRAINT "goods_receipts_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "goods_receipt_items"
ADD
  CONSTRAINT "goods_receipt_items_goods_receipt_id_purchase_order_id_fkey" FOREIGN KEY ("goods_receipt_id", "purchase_order_id") REFERENCES "goods_receipts"("id", "purchase_order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "goods_receipt_items"
ADD
  CONSTRAINT "goods_receipt_items_purchase_order_id_product_id_fkey" FOREIGN KEY ("purchase_order_id", "product_id") REFERENCES "purchase_order_items"("purchase_order_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "goods_receipt_items"
ADD
  CONSTRAINT "goods_receipt_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "inventory_balances"
ADD
  CONSTRAINT "inventory_balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "inventory_movements"
ADD
  CONSTRAINT "inventory_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "inventory_movements"
ADD
  CONSTRAINT "inventory_movements_goods_receipt_item_id_fkey" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "inventory_movements"
ADD
  CONSTRAINT "inventory_movements_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE
SET
  NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE
  "audit_logs"
ADD
  CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE
SET
  NULL ON UPDATE CASCADE;

-- SQL-only PostgreSQL constraints for the initial Prisma migration.
-- Prisma Schema Language does not represent CHECK constraints or partial indexes.
-- Keep this file appended to the generated 0_init migration; do not run it as a
-- separate script against an already-created database.
-- Authentication, roles, and permissions.
ALTER TABLE
  "users"
ADD
  CONSTRAINT "chk_users_email_not_blank" CHECK (BTRIM("email") <> ''),
ADD
  CONSTRAINT "chk_users_password_hash_not_blank" CHECK (BTRIM("password_hash") <> '');

ALTER TABLE
  "roles"
ADD
  CONSTRAINT "chk_roles_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE
  "permissions"
ADD
  CONSTRAINT "chk_permissions_code_not_blank" CHECK (BTRIM("code") <> '');

ALTER TABLE
  "refresh_sessions"
ADD
  CONSTRAINT "chk_refresh_sessions_token_hash_not_blank" CHECK (BTRIM("token_hash") <> ''),
ADD
  CONSTRAINT "chk_refresh_sessions_expiry_after_creation" CHECK ("expires_at" > "created_at"),
ADD
  CONSTRAINT "chk_refresh_sessions_not_replaced_by_self" CHECK (
    "replaced_by_session_id" IS NULL
    OR "replaced_by_session_id" <> "id"
  );

-- Suppliers and catalogue.
ALTER TABLE
  "suppliers"
ADD
  CONSTRAINT "chk_suppliers_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE
  "supplier_contacts"
ADD
  CONSTRAINT "chk_supplier_contacts_name_not_blank" CHECK (BTRIM("name") <> ''),
ADD
  CONSTRAINT "chk_supplier_contacts_email_not_blank" CHECK (
    "email" IS NULL
    OR BTRIM("email") <> ''
  ),
ADD
  CONSTRAINT "chk_supplier_contacts_phone_not_blank" CHECK (
    "phone" IS NULL
    OR BTRIM("phone") <> ''
  );

-- At most one active primary contact per supplier.
CREATE UNIQUE INDEX "uq_supplier_contacts_one_primary_per_supplier" ON "supplier_contacts" ("supplier_id")
WHERE
  "is_primary" = TRUE
  AND "is_active" = TRUE;

ALTER TABLE
  "categories"
ADD
  CONSTRAINT "chk_categories_name_not_blank" CHECK (BTRIM("name") <> '');

ALTER TABLE
  "products"
ADD
  CONSTRAINT "chk_products_sku_not_blank" CHECK (BTRIM("sku") <> ''),
ADD
  CONSTRAINT "chk_products_name_not_blank" CHECK (BTRIM("name") <> ''),
ADD
  CONSTRAINT "chk_products_unit_price_non_negative" CHECK ("unit_price" >= 0);

ALTER TABLE
  "supplier_products"
ADD
  CONSTRAINT "chk_supplier_products_sku_not_blank" CHECK (BTRIM("supplier_sku") <> ''),
ADD
  CONSTRAINT "chk_supplier_products_unit_price_positive" CHECK ("unit_price" > 0);

-- Requisition and purchase-order workflow.
ALTER TABLE
  "purchase_requisitions"
ADD
  CONSTRAINT "chk_purchase_requisitions_status" CHECK (
    "status" IN (
      'draft',
      'submitted',
      'approved',
      'rejected',
      'cancelled'
    )
  );

ALTER TABLE
  "purchase_requisition_items"
ADD
  CONSTRAINT "chk_purchase_requisition_items_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE
  "purchase_orders"
ADD
  CONSTRAINT "chk_purchase_orders_status" CHECK (
    "status" IN (
      'draft',
      'pending_approval',
      'approved',
      'rejected',
      'issued',
      'partially_received',
      'received',
      'cancelled'
    )
  );

ALTER TABLE
  "purchase_order_items"
ADD
  CONSTRAINT "chk_purchase_order_items_quantity_positive" CHECK ("quantity" > 0),
ADD
  CONSTRAINT "chk_purchase_order_items_unit_price_positive" CHECK ("unit_price" > 0);

ALTER TABLE
  "purchase_order_approvals"
ADD
  CONSTRAINT "chk_purchase_order_approvals_status" CHECK ("status" IN ('approved', 'rejected'));

-- Receiving and inventory.
ALTER TABLE
  "goods_receipts"
ADD
  CONSTRAINT "chk_goods_receipts_status" CHECK ("status" IN ('draft', 'posted', 'cancelled')),
ADD
  CONSTRAINT "chk_goods_receipts_delivery_reference_not_blank" CHECK (
    "supplier_delivery_reference" IS NULL
    OR BTRIM("supplier_delivery_reference") <> ''
  ),
ADD
  CONSTRAINT "chk_goods_receipts_posted_at" CHECK (
    (
      "status" = 'posted'
      AND "posted_at" IS NOT NULL
    )
    OR (
      "status" IN ('draft', 'cancelled')
      AND "posted_at" IS NULL
    )
  ),
ADD
  CONSTRAINT "chk_goods_receipts_posted_after_received" CHECK (
    "posted_at" IS NULL
    OR "posted_at" >= "received_at"
  );

ALTER TABLE
  "goods_receipt_items"
ADD
  CONSTRAINT "chk_goods_receipt_items_quantity_non_negative" CHECK (
    "quantity_accepted" >= 0
    AND "quantity_rejected" >= 0
  ),
ADD
  CONSTRAINT "chk_goods_receipt_items_quantity_received_positive" CHECK ("quantity_accepted" + "quantity_rejected" > 0);

ALTER TABLE
  "inventory_balances"
ADD
  CONSTRAINT "chk_inventory_balances_quantity_non_negative" CHECK ("quantity_on_hand" >= 0);

ALTER TABLE
  "inventory_movements"
ADD
  CONSTRAINT "chk_inventory_movements_type_and_quantity" CHECK (
    (
      "movement_type" = 'receipt'
      AND "quantity_delta" > 0
      AND "goods_receipt_item_id" IS NOT NULL
    )
    OR (
      "movement_type" = 'issue'
      AND "quantity_delta" < 0
      AND "goods_receipt_item_id" IS NULL
    )
    OR (
      "movement_type" = 'adjustment'
      AND "quantity_delta" <> 0
      AND "goods_receipt_item_id" IS NULL
    )
  );

-- Strengthen the Prisma-compatible optional receipt-item FK by ensuring that
-- the movement product is the same product recorded on that receipt line.
ALTER TABLE
  "inventory_movements"
ADD
  CONSTRAINT "fk_inventory_movements_receipt_item_product" FOREIGN KEY ("goods_receipt_item_id", "product_id") REFERENCES "goods_receipt_items" ("id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Idempotency lifecycle and response integrity.
ALTER TABLE
  "idempotency_records"
ADD
  CONSTRAINT "chk_idempotency_records_operation_not_blank" CHECK (BTRIM("operation") <> ''),
ADD
  CONSTRAINT "chk_idempotency_records_key_not_blank" CHECK (BTRIM("idempotency_key") <> ''),
ADD
  CONSTRAINT "chk_idempotency_records_request_hash" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
ADD
  CONSTRAINT "chk_idempotency_records_status" CHECK (
    "status" IN ('processing', 'completed', 'failed')
  ),
ADD
  CONSTRAINT "chk_idempotency_records_response_status_code" CHECK (
    "response_status_code" IS NULL
    OR "response_status_code" BETWEEN 100
    AND 599
  ),
ADD
  CONSTRAINT "chk_idempotency_records_completion" CHECK (
    (
      "status" = 'processing'
      AND "response_status_code" IS NULL
      AND "completed_at" IS NULL
    )
    OR (
      "status" IN ('completed', 'failed')
      AND "response_status_code" IS NOT NULL
      AND "completed_at" IS NOT NULL
    )
  ),
ADD
  CONSTRAINT "chk_idempotency_records_expiry" CHECK ("expires_at" > "created_at");

-- Audit events must have a meaningful action and entity reference.
ALTER TABLE
  "audit_logs"
ADD
  CONSTRAINT "chk_audit_logs_action_not_blank" CHECK (BTRIM("action") <> ''),
ADD
  CONSTRAINT "chk_audit_logs_entity_type_not_blank" CHECK (BTRIM("entity_type") <> ''),
ADD
  CONSTRAINT "chk_audit_logs_entity_id_not_blank" CHECK (BTRIM("entity_id") <> '');