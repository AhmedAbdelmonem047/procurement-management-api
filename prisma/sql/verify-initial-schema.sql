-- Verify the applied Prisma schema directly from PostgreSQL catalogs.
-- Read-only with respect to application objects/data. Temporary expected-value
-- tables exist only for this psql session. Run against local procurement_db.
--
-- PowerShell:
-- psql -h localhost -p 5432 -U postgres -d procurement_db `
--   -v ON_ERROR_STOP=1 -f .\prisma\sql\verify-initial-schema.sql

CREATE TEMP TABLE _expected_fk (
  child_table text NOT NULL,
  child_columns text[] NOT NULL,
  parent_table text NOT NULL,
  parent_columns text[] NOT NULL
) ON COMMIT PRESERVE ROWS;

INSERT INTO _expected_fk VALUES ('user_roles', ARRAY['user_id']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('user_roles', ARRAY['role_id']::text[], 'roles', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('role_permissions', ARRAY['role_id']::text[], 'roles', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('role_permissions', ARRAY['permission_id']::text[], 'permissions', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('refresh_sessions', ARRAY['user_id']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('refresh_sessions', ARRAY['replaced_by_session_id']::text[], 'refresh_sessions', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('supplier_contacts', ARRAY['supplier_id']::text[], 'suppliers', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('products', ARRAY['category_id']::text[], 'categories', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('supplier_products', ARRAY['supplier_id']::text[], 'suppliers', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('supplier_products', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_requisitions', ARRAY['requester_id']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_requisition_items', ARRAY['purchase_requisition_id']::text[], 'purchase_requisitions', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_requisition_items', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_orders', ARRAY['purchase_requisition_id']::text[], 'purchase_requisitions', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_orders', ARRAY['supplier_id']::text[], 'suppliers', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_orders', ARRAY['created_by_id']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_items', ARRAY['purchase_order_id', 'purchase_requisition_id', 'supplier_id']::text[], 'purchase_orders', ARRAY['id', 'purchase_requisition_id', 'supplier_id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_items', ARRAY['purchase_requisition_id', 'product_id']::text[], 'purchase_requisition_items', ARRAY['purchase_requisition_id', 'product_id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_items', ARRAY['supplier_id', 'product_id']::text[], 'supplier_products', ARRAY['supplier_id', 'product_id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_items', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_approvals', ARRAY['purchase_order_id']::text[], 'purchase_orders', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('purchase_order_approvals', ARRAY['approver_id']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('goods_receipts', ARRAY['purchase_order_id']::text[], 'purchase_orders', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('goods_receipts', ARRAY['received_by']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('goods_receipt_items', ARRAY['goods_receipt_id', 'purchase_order_id']::text[], 'goods_receipts', ARRAY['id', 'purchase_order_id']::text[]);
INSERT INTO _expected_fk VALUES ('goods_receipt_items', ARRAY['purchase_order_id', 'product_id']::text[], 'purchase_order_items', ARRAY['purchase_order_id', 'product_id']::text[]);
INSERT INTO _expected_fk VALUES ('goods_receipt_items', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('inventory_balances', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('inventory_movements', ARRAY['product_id']::text[], 'products', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('inventory_movements', ARRAY['goods_receipt_item_id']::text[], 'goods_receipt_items', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('inventory_movements', ARRAY['performed_by']::text[], 'users', ARRAY['id']::text[]);
INSERT INTO _expected_fk VALUES ('inventory_movements', ARRAY['goods_receipt_item_id', 'product_id']::text[], 'goods_receipt_items', ARRAY['id', 'product_id']::text[]);
INSERT INTO _expected_fk VALUES ('audit_logs', ARRAY['actor_id']::text[], 'users', ARRAY['id']::text[]);

CREATE TEMP TABLE _expected_key (
  key_type "char" NOT NULL,
  table_name text NOT NULL,
  columns text[] NOT NULL
) ON COMMIT PRESERVE ROWS;

INSERT INTO _expected_key VALUES ('p', 'users', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'users', ARRAY['email']::text[]);
INSERT INTO _expected_key VALUES ('p', 'roles', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'roles', ARRAY['name']::text[]);
INSERT INTO _expected_key VALUES ('p', 'permissions', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'permissions', ARRAY['code']::text[]);
INSERT INTO _expected_key VALUES ('p', 'user_roles', ARRAY['user_id', 'role_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'role_permissions', ARRAY['role_id', 'permission_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'refresh_sessions', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'refresh_sessions', ARRAY['token_hash']::text[]);
INSERT INTO _expected_key VALUES ('u', 'refresh_sessions', ARRAY['replaced_by_session_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'suppliers', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'supplier_contacts', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'categories', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'categories', ARRAY['name']::text[]);
INSERT INTO _expected_key VALUES ('p', 'products', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'products', ARRAY['sku']::text[]);
INSERT INTO _expected_key VALUES ('p', 'supplier_products', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'supplier_products', ARRAY['supplier_id', 'product_id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'supplier_products', ARRAY['supplier_id', 'supplier_sku']::text[]);
INSERT INTO _expected_key VALUES ('p', 'purchase_requisitions', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'purchase_requisition_items', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'purchase_requisition_items', ARRAY['purchase_requisition_id', 'product_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'purchase_orders', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'purchase_orders', ARRAY['id', 'purchase_requisition_id', 'supplier_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'purchase_order_items', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'purchase_order_items', ARRAY['purchase_order_id', 'product_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'purchase_order_approvals', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'goods_receipts', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'goods_receipts', ARRAY['id', 'purchase_order_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'goods_receipt_items', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'goods_receipt_items', ARRAY['goods_receipt_id', 'product_id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'goods_receipt_items', ARRAY['id', 'product_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'inventory_balances', ARRAY['product_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'inventory_movements', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'inventory_movements', ARRAY['goods_receipt_item_id']::text[]);
INSERT INTO _expected_key VALUES ('p', 'idempotency_records', ARRAY['id']::text[]);
INSERT INTO _expected_key VALUES ('u', 'idempotency_records', ARRAY['operation', 'idempotency_key']::text[]);
INSERT INTO _expected_key VALUES ('p', 'audit_logs', ARRAY['id']::text[]);

CREATE TEMP TABLE _expected_check (
  table_name text NOT NULL,
  constraint_name text NOT NULL
) ON COMMIT PRESERVE ROWS;

INSERT INTO _expected_check VALUES ('users', 'chk_users_email_not_blank');
INSERT INTO _expected_check VALUES ('users', 'chk_users_password_hash_not_blank');
INSERT INTO _expected_check VALUES ('roles', 'chk_roles_name_not_blank');
INSERT INTO _expected_check VALUES ('permissions', 'chk_permissions_code_not_blank');
INSERT INTO _expected_check VALUES ('refresh_sessions', 'chk_refresh_sessions_token_hash_not_blank');
INSERT INTO _expected_check VALUES ('refresh_sessions', 'chk_refresh_sessions_expiry_after_creation');
INSERT INTO _expected_check VALUES ('refresh_sessions', 'chk_refresh_sessions_not_replaced_by_self');
INSERT INTO _expected_check VALUES ('suppliers', 'chk_suppliers_name_not_blank');
INSERT INTO _expected_check VALUES ('supplier_contacts', 'chk_supplier_contacts_name_not_blank');
INSERT INTO _expected_check VALUES ('supplier_contacts', 'chk_supplier_contacts_email_not_blank');
INSERT INTO _expected_check VALUES ('supplier_contacts', 'chk_supplier_contacts_phone_not_blank');
INSERT INTO _expected_check VALUES ('categories', 'chk_categories_name_not_blank');
INSERT INTO _expected_check VALUES ('products', 'chk_products_sku_not_blank');
INSERT INTO _expected_check VALUES ('products', 'chk_products_name_not_blank');
INSERT INTO _expected_check VALUES ('products', 'chk_products_unit_price_non_negative');
INSERT INTO _expected_check VALUES ('supplier_products', 'chk_supplier_products_sku_not_blank');
INSERT INTO _expected_check VALUES ('supplier_products', 'chk_supplier_products_unit_price_positive');
INSERT INTO _expected_check VALUES ('purchase_requisitions', 'chk_purchase_requisitions_status');
INSERT INTO _expected_check VALUES ('purchase_requisition_items', 'chk_purchase_requisition_items_quantity_positive');
INSERT INTO _expected_check VALUES ('purchase_orders', 'chk_purchase_orders_status');
INSERT INTO _expected_check VALUES ('purchase_order_items', 'chk_purchase_order_items_quantity_positive');
INSERT INTO _expected_check VALUES ('purchase_order_items', 'chk_purchase_order_items_unit_price_positive');
INSERT INTO _expected_check VALUES ('purchase_order_approvals', 'chk_purchase_order_approvals_status');
INSERT INTO _expected_check VALUES ('goods_receipts', 'chk_goods_receipts_status');
INSERT INTO _expected_check VALUES ('goods_receipts', 'chk_goods_receipts_delivery_reference_not_blank');
INSERT INTO _expected_check VALUES ('goods_receipts', 'chk_goods_receipts_posted_at');
INSERT INTO _expected_check VALUES ('goods_receipts', 'chk_goods_receipts_posted_after_received');
INSERT INTO _expected_check VALUES ('goods_receipt_items', 'chk_goods_receipt_items_quantity_non_negative');
INSERT INTO _expected_check VALUES ('goods_receipt_items', 'chk_goods_receipt_items_quantity_received_positive');
INSERT INTO _expected_check VALUES ('inventory_balances', 'chk_inventory_balances_quantity_non_negative');
INSERT INTO _expected_check VALUES ('inventory_movements', 'chk_inventory_movements_type_and_quantity');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_operation_not_blank');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_key_not_blank');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_request_hash');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_status');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_response_status_code');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_completion');
INSERT INTO _expected_check VALUES ('idempotency_records', 'chk_idempotency_records_expiry');
INSERT INTO _expected_check VALUES ('audit_logs', 'chk_audit_logs_action_not_blank');
INSERT INTO _expected_check VALUES ('audit_logs', 'chk_audit_logs_entity_type_not_blank');
INSERT INTO _expected_check VALUES ('audit_logs', 'chk_audit_logs_entity_id_not_blank');

DO $$
DECLARE
  missing text;
BEGIN
  -- Foreign keys: compare ordered child and parent column lists, not generated names.
  SELECT string_agg(format('%s(%s) -> %s(%s)', e.child_table,
      array_to_string(e.child_columns, ','), e.parent_table,
      array_to_string(e.parent_columns, ',')), E'\n')
    INTO missing
  FROM _expected_fk e
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class child_rel ON child_rel.oid = c.conrelid
    JOIN pg_namespace child_ns ON child_ns.oid = child_rel.relnamespace
    JOIN pg_class parent_rel ON parent_rel.oid = c.confrelid
    JOIN pg_namespace parent_ns ON parent_ns.oid = parent_rel.relnamespace
    CROSS JOIN LATERAL (
      SELECT array_agg(child_att.attname::text ORDER BY child_key.ordinality) AS cols
      FROM unnest(c.conkey) WITH ORDINALITY AS child_key(attnum, ordinality)
      JOIN pg_attribute child_att ON child_att.attrelid = child_rel.oid
        AND child_att.attnum = child_key.attnum
    ) child_cols
    CROSS JOIN LATERAL (
      SELECT array_agg(parent_att.attname::text ORDER BY parent_key.ordinality) AS cols
      FROM unnest(c.confkey) WITH ORDINALITY AS parent_key(attnum, ordinality)
      JOIN pg_attribute parent_att ON parent_att.attrelid = parent_rel.oid
        AND parent_att.attnum = parent_key.attnum
    ) parent_cols
    WHERE c.contype = 'f'
      AND c.convalidated
      AND child_ns.nspname = current_schema()
      AND parent_ns.nspname = current_schema()
      AND child_rel.relname = e.child_table
      AND parent_rel.relname = e.parent_table
      AND child_cols.cols = e.child_columns
      AND parent_cols.cols = e.parent_columns
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prisma schema verification failed: missing or unvalidated foreign keys:%', E'\n' || missing;
  END IF;

  -- Primary keys are represented in pg_constraint (contype = 'p').
  -- Prisma Migrate represents PostgreSQL @unique / @@unique definitions as
  -- unique indexes, which are catalogued in pg_index and are not guaranteed
  -- to have a corresponding pg_constraint row. Check PKs and unique indexes
  -- separately so valid Prisma-generated uniqueness is not reported missing.
  SELECT string_agg(format('PK %s(%s)', e.table_name, array_to_string(e.columns, ',')), E'\n')
    INTO missing
  FROM _expected_key e
  WHERE e.key_type = 'p'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_class rel ON rel.oid = c.conrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
      CROSS JOIN LATERAL (
        SELECT array_agg(att.attname::text ORDER BY k.ordinality) AS cols
        FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ordinality)
        JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = k.attnum
      ) actual_cols
      WHERE c.contype = 'p'
        AND c.convalidated
        AND ns.nspname = current_schema()
        AND rel.relname = e.table_name
        AND actual_cols.cols = e.columns
    );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prisma schema verification failed: missing or unvalidated primary keys:%', E'\n' || missing;
  END IF;

  -- Verify every expected UNIQUE definition using pg_index. This includes
  -- both indexes created by Prisma for @unique / @@unique and unique
  -- constraints backed by indexes. Exclude partial/expression indexes here;
  -- the intentionally partial supplier-contact index is checked separately.
  SELECT string_agg(format('UNIQUE INDEX %s(%s)', e.table_name, array_to_string(e.columns, ',')), E'\n')
    INTO missing
  FROM _expected_key e
  WHERE e.key_type = 'u'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_index i
      JOIN pg_class tbl ON tbl.oid = i.indrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      CROSS JOIN LATERAL (
        SELECT array_agg(att.attname::text ORDER BY k.ordinality) AS cols
        FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum, ordinality)
        JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = k.attnum
        WHERE k.ordinality <= i.indnkeyatts
      ) actual_cols
      WHERE i.indisunique
        AND NOT i.indisprimary
        AND i.indisvalid
        AND i.indisready
        AND i.indpred IS NULL
        AND i.indexprs IS NULL
        AND ns.nspname = current_schema()
        AND tbl.relname = e.table_name
        AND actual_cols.cols = e.columns
    );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prisma schema verification failed: missing or invalid unique indexes:%', E'\n' || missing;
  END IF;

  -- Named CHECK constraints must exist and be validated.
  SELECT string_agg(format('%s.%s', e.table_name, e.constraint_name), E'\n')
    INTO missing
  FROM _expected_check e
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    WHERE c.contype = 'c'
      AND c.convalidated
      AND ns.nspname = current_schema()
      AND rel.relname = e.table_name
      AND c.conname = e.constraint_name
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prisma schema verification failed: missing or NOT VALID CHECK constraints:%', E'\n' || missing;
  END IF;

  -- The partial unique index is not a UNIQUE constraint, so verify it separately.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_class idx ON idx.oid = i.indexrelid
    WHERE ns.nspname = current_schema()
      AND tbl.relname = 'supplier_contacts'
      AND idx.relname = 'uq_supplier_contacts_one_primary_per_supplier'
      AND i.indisunique
      AND i.indisvalid
      AND i.indpred IS NOT NULL
      AND pg_get_expr(i.indpred, i.indrelid) ILIKE '%is_primary%'
      AND pg_get_expr(i.indpred, i.indrelid) ILIKE '%is_active%'
  ) THEN
    RAISE EXCEPTION 'Prisma schema verification failed: missing/invalid partial unique index uq_supplier_contacts_one_primary_per_supplier';
  END IF;
END $$;

-- Deterministic baseline seed. The counts are the expected outcome reported by
-- the RBAC seed command. This is an assertion, not a write.
DO $$
DECLARE
  role_count integer;
  permission_count integer;
  grant_count integer;
BEGIN
  SELECT count(*)
  INTO role_count
  FROM roles
  WHERE name IN ('admin', 'buyer', 'approver', 'warehouse');

  SELECT count(*)
  INTO permission_count
  FROM permissions
  WHERE code IN (
    'users.manage',
    'roles.manage',
    'suppliers.read',
    'suppliers.manage',
    'catalog.read',
    'catalog.manage',
    'requisitions.create',
    'requisitions.read.own',
    'requisitions.read.all',
    'requisitions.submit',
    'requisitions.cancel',
    'requisitions.approve',
    'purchase_orders.read',
    'purchase_orders.manage',
    'purchase_orders.approve',
    'goods_receipts.read',
    'goods_receipts.create',
    'goods_receipts.post',
    'inventory.read',
    'inventory.adjust',
    'audit.read'
  );

  SELECT count(*)
  INTO grant_count
  FROM role_permissions AS rp
  JOIN roles AS r ON r.id = rp.role_id
  WHERE r.name IN ('admin', 'buyer', 'approver', 'warehouse');

  IF role_count <> 4 OR permission_count <> 21 OR grant_count <> 40 THEN
    RAISE EXCEPTION 'Prisma schema verification failed: seed counts are roles %, permissions %, role-permission grants %; expected 4, 21, 40',
      role_count, permission_count, grant_count;
  END IF;
END $$;

SELECT 'PASS' AS verification_status,
       (SELECT count(*) FROM _expected_fk) AS expected_foreign_keys_checked,
       (SELECT count(*) FROM _expected_key WHERE key_type = 'p') AS primary_keys_checked,
       (SELECT count(*) FROM _expected_key WHERE key_type = 'u') AS unique_indexes_checked,
       (SELECT count(*) FROM _expected_check) AS check_constraints_checked,
       'uq_supplier_contacts_one_primary_per_supplier' AS partial_unique_index_checked,
       (SELECT count(*) FROM roles
        WHERE name IN ('admin', 'buyer', 'approver', 'warehouse')) AS baseline_roles,
       (SELECT count(*) FROM permissions
        WHERE code IN (
          'users.manage', 'roles.manage', 'suppliers.read', 'suppliers.manage',
          'catalog.read', 'catalog.manage', 'requisitions.create',
          'requisitions.read.own', 'requisitions.read.all', 'requisitions.submit',
          'requisitions.cancel', 'requisitions.approve', 'purchase_orders.read', 'purchase_orders.manage', 'purchase_orders.approve',
          'goods_receipts.read', 'goods_receipts.create', 'goods_receipts.post',
          'inventory.read', 'inventory.adjust', 'audit.read'
        )) AS baseline_permissions,
       (SELECT count(*) FROM role_permissions AS rp
        JOIN roles AS r ON r.id = rp.role_id
        WHERE r.name IN ('admin', 'buyer', 'approver', 'warehouse')) AS baseline_role_permission_grants;
