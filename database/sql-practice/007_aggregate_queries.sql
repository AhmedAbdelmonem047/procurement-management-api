-- Aggregate queries for supplier/product relationships and procurement spending.
--
-- Prerequisites:
-- 001_core_tables.sql
-- 002_constraints.sql
-- 004_seed_data.sql
-- 006_supplier_products.sql
--
-- Run while connected to procurement_db.
--
-- The supplier-product sample associations below are inserted once.
-- The purchase-order examples use CTE sample data because the actual
-- purchase_orders and purchase_order_items tables are created by the purchase-order schema exercise.
--
-- Currency is not defined in the current database schema.
-- All monetary values below are illustrative amounts in one consistent currency.

-- ============================================================
-- SAMPLE DATA: Supplier-specific product offers
-- ============================================================

INSERT INTO public.supplier_products (
    supplier_id,
    product_id,
    supplier_sku,
    unit_price
)
SELECT
    s.id,
    p.id,
    seed.supplier_sku,
    seed.unit_price
FROM (
    VALUES
        ('Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-PAPER-A4-001', 'ATL-PAPER-001', 175.00::NUMERIC),

        ('Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-CHAIR-001', 'ATL-CHAIR-001', 3100.00::NUMERIC),

        ('Atlas Office Supplies', 'sales@atlas-office.example',
         'SAFE-GLOVES-001', 'ATL-GLOVES-001', 92.00::NUMERIC),

        ('Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-LAPTOP-001', 'CED-LAPTOP-001', 27900.00::NUMERIC),

        ('Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 'CED-MONITOR-001', 6200.00::NUMERIC),

        ('Cedar IT Distribution', 'contact@cedar-it.example',
         'NET-ROUTER-001', 'CED-ROUTER-001', 12200.00::NUMERIC),

        ('Delta Network Systems', 'sales@delta-network.example',
         'NET-SWITCH-001', 'DEL-SWITCH-001', 7500.00::NUMERIC),

        ('Delta Network Systems', 'sales@delta-network.example',
         'NET-ROUTER-001', 'DEL-ROUTER-001', 11900.00::NUMERIC),

        ('Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-GLOVES-001', 'HAR-GLOVES-001', 90.00::NUMERIC),

        ('Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-HELMET-001', 'HAR-HELMET-001', 395.00::NUMERIC)
) AS seed(
    supplier_name,
    supplier_email,
    product_sku,
    supplier_sku,
    unit_price
)
JOIN public.suppliers AS s
    ON s.name = seed.supplier_name
   AND s.contact_email = seed.supplier_email
JOIN public.products AS p
    ON p.sku = seed.product_sku
ON CONFLICT DO NOTHING;


-- ============================================================
-- AGGREGATION-QUERY: GROUP BY / HAVING
-- ============================================================

-- Query 1: Count the number of products offered by each supplier.
-- LEFT JOIN also includes suppliers that currently offer zero products.
--
-- Expected:
-- Atlas Office Supplies: 3
-- Cedar IT Distribution: 3
-- Delta Network Systems: 2
-- Harbor Safety Products: 2

SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    COUNT(sp.product_id) AS product_count
FROM public.suppliers AS s
LEFT JOIN public.supplier_products AS sp
    ON sp.supplier_id = s.id
WHERE s.contact_email IN (
    'sales@atlas-office.example',
    'contact@cedar-it.example',
    'sales@delta-network.example',
    'orders@harbor-safety.example'
)
GROUP BY s.id, s.name
ORDER BY product_count DESC, s.name;


-- Query 2: Find suppliers offering at least two different products.
-- HAVING filters groups after GROUP BY.
--
-- Expected: All four seeded suppliers.

SELECT
    s.name AS supplier_name,
    COUNT(sp.product_id) AS product_count
FROM public.suppliers AS s
JOIN public.supplier_products AS sp
    ON sp.supplier_id = s.id
WHERE s.contact_email IN (
    'sales@atlas-office.example',
    'contact@cedar-it.example',
    'sales@delta-network.example',
    'orders@harbor-safety.example'
)
GROUP BY s.id, s.name
HAVING COUNT(sp.product_id) >= 2
ORDER BY product_count DESC, s.name;


-- Query 3: Find products available from more than one supplier.
--
-- Expected:
-- NET-ROUTER-001: 2 suppliers
-- SAFE-GLOVES-001: 2 suppliers

SELECT
    p.sku,
    p.name AS product_name,
    COUNT(sp.supplier_id) AS supplier_count
FROM public.products AS p
JOIN public.supplier_products AS sp
    ON sp.product_id = p.id
WHERE p.sku IN (
    'OFF-PAPER-A4-001',
    'OFF-CHAIR-001',
    'IT-LAPTOP-001',
    'IT-MONITOR-001',
    'NET-SWITCH-001',
    'NET-ROUTER-001',
    'SAFE-GLOVES-001',
    'SAFE-HELMET-001'
)
GROUP BY p.id, p.sku, p.name
HAVING COUNT(sp.supplier_id) > 1
ORDER BY supplier_count DESC, p.sku;


-- Query 4: Calculate total actual sample spending per supplier.
-- HAVING returns only suppliers with spending greater than 10,000.
--
-- The CTE simulates purchase-order line data until the purchase-order schema exercise creates
-- the actual purchase_orders and purchase_order_items tables.
--
-- Expected:
-- Cedar IT Distribution: 105,400.00
-- Delta Network Systems: 46,300.00
-- Harbor Safety Products: 12,400.00
-- Atlas is excluded because its total is 7,950.00.

WITH sample_order_lines (
    order_number,
    order_date,
    supplier_name,
    supplier_email,
    product_sku,
    quantity,
    unit_price
) AS (
    VALUES
        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-PAPER-A4-001', 10::INTEGER, 175.00::NUMERIC),

        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-CHAIR-001', 2::INTEGER, 3100.00::NUMERIC),

        ('PO-2026-002', DATE '2026-01-28',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 5::INTEGER, 6200.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-SWITCH-001', 3::INTEGER, 7500.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-ROUTER-001', 2::INTEGER, 11900.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-HELMET-001', 20::INTEGER, 395.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-GLOVES-001', 50::INTEGER, 90.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-LAPTOP-001', 2::INTEGER, 27900.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 3::INTEGER, 6200.00::NUMERIC)
)
SELECT
    s.name AS supplier_name,
    SUM(ol.quantity * ol.unit_price) AS total_supplier_spending
FROM sample_order_lines AS ol
JOIN public.suppliers AS s
    ON s.name = ol.supplier_name
   AND s.contact_email = ol.supplier_email
JOIN public.products AS p
    ON p.sku = ol.product_sku
GROUP BY s.id, s.name
HAVING SUM(ol.quantity * ol.unit_price) > 10000
ORDER BY total_supplier_spending DESC;


-- ============================================================
-- AGGREGATION-QUERY: Order totals
-- ============================================================

-- Query 5: Calculate the total value of each purchase order.
-- Each order can contain multiple product lines.
--
-- Expected:
-- PO-2026-001:  7,950.00
-- PO-2026-002: 31,000.00
-- PO-2026-003: 46,300.00
-- PO-2026-004: 12,400.00
-- PO-2026-005: 74,400.00

WITH sample_order_lines (
    order_number,
    order_date,
    supplier_name,
    supplier_email,
    product_sku,
    quantity,
    unit_price
) AS (
    VALUES
        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-PAPER-A4-001', 10::INTEGER, 175.00::NUMERIC),

        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-CHAIR-001', 2::INTEGER, 3100.00::NUMERIC),

        ('PO-2026-002', DATE '2026-01-28',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 5::INTEGER, 6200.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-SWITCH-001', 3::INTEGER, 7500.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-ROUTER-001', 2::INTEGER, 11900.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-HELMET-001', 20::INTEGER, 395.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-GLOVES-001', 50::INTEGER, 90.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-LAPTOP-001', 2::INTEGER, 27900.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 3::INTEGER, 6200.00::NUMERIC)
)
SELECT
    ol.order_number,
    ol.order_date,
    s.name AS supplier_name,
    COUNT(*) AS order_line_count,
    SUM(ol.quantity * ol.unit_price) AS order_total
FROM sample_order_lines AS ol
JOIN public.suppliers AS s
    ON s.name = ol.supplier_name
   AND s.contact_email = ol.supplier_email
JOIN public.products AS p
    ON p.sku = ol.product_sku
GROUP BY
    ol.order_number,
    ol.order_date,
    s.id,
    s.name
ORDER BY ol.order_date, ol.order_number;


-- ============================================================
-- AGGREGATION-QUERY: Monthly spending
-- ============================================================

-- Query 6: Calculate total procurement spending for each month.
-- DATE_TRUNC groups all order lines belonging to the same month.
--
-- Expected:
-- January 2026: 39,950? 
-- February 2026: 58,700.00
-- March 2026: 74,400.00

WITH sample_order_lines (
    order_number,
    order_date,
    supplier_name,
    supplier_email,
    product_sku,
    quantity,
    unit_price
) AS (
    VALUES
        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-PAPER-A4-001', 10::INTEGER, 175.00::NUMERIC),

        ('PO-2026-001', DATE '2026-01-20',
         'Atlas Office Supplies', 'sales@atlas-office.example',
         'OFF-CHAIR-001', 2::INTEGER, 3100.00::NUMERIC),

        ('PO-2026-002', DATE '2026-01-28',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 5::INTEGER, 6200.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-SWITCH-001', 3::INTEGER, 7500.00::NUMERIC),

        ('PO-2026-003', DATE '2026-02-03',
         'Delta Network Systems', 'sales@delta-network.example',
         'NET-ROUTER-001', 2::INTEGER, 11900.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-HELMET-001', 20::INTEGER, 395.00::NUMERIC),

        ('PO-2026-004', DATE '2026-02-18',
         'Harbor Safety Products', 'orders@harbor-safety.example',
         'SAFE-GLOVES-001', 50::INTEGER, 90.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-LAPTOP-001', 2::INTEGER, 27900.00::NUMERIC),

        ('PO-2026-005', DATE '2026-03-05',
         'Cedar IT Distribution', 'contact@cedar-it.example',
         'IT-MONITOR-001', 3::INTEGER, 6200.00::NUMERIC)
)
SELECT
    DATE_TRUNC('month', ol.order_date)::DATE AS spend_month,
    SUM(ol.quantity * ol.unit_price) AS monthly_spending
FROM sample_order_lines AS ol
JOIN public.suppliers AS s
    ON s.name = ol.supplier_name
   AND s.contact_email = ol.supplier_email
JOIN public.products AS p
    ON p.sku = ol.product_sku
GROUP BY DATE_TRUNC('month', ol.order_date)
ORDER BY spend_month;
