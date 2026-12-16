-- Add only indexes justified by the current schema and query workload.
--
-- Run after 001_core_tables.sql, 006_supplier_products.sql,
-- 008_purchase_requisitions.sql, 009_purchase_orders.sql, and
-- 010_purchase_order_approvals.sql, while connected to procurement_db.
-- This script is safe to re-run.
--
-- IMPORTANT:
-- Several foreign-key and join indexes already exist. This file
-- adds only the missing reverse-lookup indexes and replaces one narrow index
-- with a composite index that also supports the per-supplier recent-order
-- access pattern. See the rationale under each statement.

BEGIN;

-- --------------------------------------------------------------------------
-- Index 1: products.category_id
--
-- Intended query/use cases:
--   * Product catalogue queries filtered by category_id.
--   * The referencing-side lookup for fk_products_category when a category
--     is updated or a category DELETE is checked against dependent products.
--
-- The categories primary key already indexes categories.id; this index is
-- on the referencing column in products, which PostgreSQL does not create
-- automatically for a foreign key.
-- --------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_products_category_id
    ON public.products (category_id);

-- --------------------------------------------------------------------------
-- Index 2: supplier_products.product_id
--
-- Intended query/use cases:
--   * 007_aggregate_queries.sql, Query 3: find products offered by multiple
--     suppliers (lookup supplier_products rows by product_id).
--   * Product deletion/update checks for fk_supplier_products_product.
--
-- uq_supplier_products_supplier_product already begins with supplier_id and
-- supports supplier-led lookups, but it cannot efficiently serve a lookup
-- by product_id alone. This index supplies that missing reverse direction.
-- --------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_supplier_products_product_id
    ON public.supplier_products (product_id);

-- --------------------------------------------------------------------------
-- Index 3: purchase_orders(supplier_id, created_at DESC, id DESC)
--
-- Intended query/use cases:
--   * 013_advanced_queries.sql, Query 6: ROW_NUMBER() PARTITION BY supplier_id
--     ORDER BY created_at DESC, id DESC to return each supplier's three
--     most recent purchase orders.
--   * Supplier order-history access, where orders are retrieved per supplier
--     in reverse chronological order.
--   * The leading supplier_id also supports the supplier foreign-key lookup
--     and supplier-led joins previously served by the single-column index.
--
-- The procurement index on supplier_id alone is replaced, not duplicated. A B-tree
-- composite index can serve lookups on its leftmost supplier_id column, while
-- additionally carrying the order required by the recent-history query.
-- --------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_purchase_orders_supplier_id;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier_created_at_id
    ON public.purchase_orders (supplier_id, created_at DESC, id DESC);

COMMIT;

-- --------------------------------------------------------------------------
-- Existing indexes deliberately NOT recreated here:
--
-- * purchase_requisitions(requester_id), purchase_requisitions(status), and
--   purchase_requisition_items(product_id) are created in 008.
-- * purchase_orders(purchase_requisition_id) and purchase_orders(status) are
--   created in 009.
-- * purchase_order_items(purchase_order_id, product_id) is already covered
--   by uq_purchase_order_items_order_product. The indexes on
--   (purchase_requisition_id, product_id), (supplier_id, product_id), and
--   product_id are also created in 009 for their respective joins/FKs.
-- * purchase_order_approvals(purchase_order_id, decided_at DESC, id DESC)
--   and purchase_order_approvals(approver_id) are created in 010.
-- * supplier_products(supplier_id, product_id) and
--   supplier_products(supplier_id, supplier_sku) are unique constraints;
--   their indexes already support supplier-led lookups.
--
-- No extra index is added to low-cardinality status columns or to columns
-- already covered by a primary-key/unique/composite index. Whether a candidate
-- is actually selected by PostgreSQL must be checked with EXPLAIN (ANALYZE,
-- BUFFERS) using representative data; an index existing does not guarantee
-- that the planner will use it, especially on this small practice dataset.
-- --------------------------------------------------------------------------
