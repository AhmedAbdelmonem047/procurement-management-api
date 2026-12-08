-- ============================================================
-- SELECT filters and comparison operators
-- ============================================================

-- Query 1: List all suppliers alphabetically.
-- Expected: Four seeded suppliers, ordered by name.
SELECT id, name, contact_email, is_active
FROM public.suppliers
WHERE name IN (
    'Atlas Office Supplies',
    'Cedar IT Distribution',
    'Delta Network Systems',
    'Harbor Safety Products'
)
ORDER BY name ASC;

-- Query 2: Find active suppliers.
-- Expected: All four seeded suppliers (the seed script marks them active).
SELECT id, name, contact_email
FROM public.suppliers
WHERE is_active = TRUE
  AND name IN (
      'Atlas Office Supplies',
      'Cedar IT Distribution',
      'Delta Network Systems',
      'Harbor Safety Products'
  )
ORDER BY name;

-- Query 3: Find suppliers whose contact email contains 'atlas'.
-- Expected: Atlas Office Supplies.
SELECT id, name, contact_email
FROM public.suppliers
WHERE contact_email ILIKE '%atlas%';

-- Query 4: Find products priced above 5,000.
-- Expected: Laptop, monitor, network switch, and business router.
SELECT sku, name, unit_price
FROM public.products
WHERE unit_price > 5000
ORDER BY unit_price DESC;

-- Query 5: Find products priced between 100 and 1,000 (inclusive).
-- Expected: A4 Copy Paper and Industrial Safety Helmet.
SELECT sku, name, unit_price
FROM public.products
WHERE unit_price BETWEEN 100 AND 1000
ORDER BY unit_price ASC;

-- Query 6: Find products that cost 500 or less.
-- Expected: A4 Copy Paper, Industrial Safety Gloves, and Industrial Safety Helmet.
SELECT sku, name, unit_price
FROM public.products
WHERE unit_price <= 500
ORDER BY unit_price ASC;

-- ============================================================
-- JOINs, text filters, sorting, LIMIT and pagination
-- ============================================================

-- Query 7: List products in the Networking category.
-- Expected: The 24-Port Gigabit Ethernet Switch and Business Router.
SELECT
    p.sku,
    p.name AS product_name,
    c.name AS category_name,
    p.unit_price
FROM public.products AS p
JOIN public.categories AS c
    ON c.id = p.category_id
WHERE c.name = 'Networking'
ORDER BY p.name;

-- Query 8: Find products in either IT Equipment or Networking.
-- Expected: Four products across the two requested categories.
SELECT
    p.sku,
    p.name AS product_name,
    c.name AS category_name,
    p.unit_price
FROM public.products AS p
JOIN public.categories AS c
    ON c.id = p.category_id
WHERE c.name IN ('IT Equipment', 'Networking')
ORDER BY c.name, p.unit_price DESC;

-- Query 9: Search product names containing the word 'office' (case-insensitive).
-- Expected: Ergonomic Office Chair.
SELECT sku, name, unit_price
FROM public.products
WHERE name ILIKE '%office%'
ORDER BY name;

-- Query 10: Sort all seeded products from least expensive to most expensive.
-- Expected: Eight products in ascending price order.
SELECT sku, name, unit_price
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
)
ORDER BY unit_price ASC, sku ASC;

-- Query 11: Sort all seeded products from most expensive to least expensive.
-- Expected: Eight products in descending price order.
SELECT sku, name, unit_price
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
)
ORDER BY unit_price DESC, sku ASC;

-- Query 12: Return the three most expensive seeded products.
-- Expected: Laptop, Business Router, and 24-Port Gigabit Ethernet Switch.
SELECT sku, name, unit_price
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
)
ORDER BY unit_price DESC, sku ASC
LIMIT 3;

-- Query 13: First page of products, three rows per page.
-- Expected: First three SKUs alphabetically.
SELECT sku, name, unit_price
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
)
ORDER BY sku ASC
LIMIT 3 OFFSET 0;

-- Query 14: Second page of products, three rows per page.
-- Expected: Next three SKUs alphabetically; OFFSET skips the first three rows.
SELECT sku, name, unit_price
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
)
ORDER BY sku ASC
LIMIT 3 OFFSET 3;

-- Query 15: Filter active products costing more than 1,000, most expensive first.
-- Expected: Five seeded products.
SELECT sku, name, unit_price
FROM public.products
WHERE is_active = TRUE
  AND unit_price > 1000
  AND sku IN (
      'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
      'IT-LAPTOP-001', 'IT-MONITOR-001',
      'NET-SWITCH-001', 'NET-ROUTER-001',
      'SAFE-GLOVES-001', 'SAFE-HELMET-001'
  )
ORDER BY unit_price DESC;

-- ============================================================
-- UPDATE safely inside transactions
-- ============================================================

-- Query 16: Temporarily increase the A4 paper price by 50.
-- Expected: One row is returned with a temporary price of 230.00.
-- ROLLBACK restores the original price of 180.00.
BEGIN;

UPDATE public.products
SET unit_price = unit_price + 50.00,
    updated_at = CURRENT_TIMESTAMP
WHERE sku = 'OFF-PAPER-A4-001'
  AND name = 'A4 Copy Paper (500 Sheets)'
  AND unit_price = 180.00
  AND is_active = TRUE
RETURNING sku, name, unit_price;

-- Inspect the temporary value before rolling back.
SELECT sku, name, unit_price
FROM public.products
WHERE sku = 'OFF-PAPER-A4-001';

ROLLBACK;

-- Verify that the original seeded price remains 180.00.
SELECT sku, name, unit_price
FROM public.products
WHERE sku = 'OFF-PAPER-A4-001';

-- Query 17: Temporarily deactivate one supplier.
-- Expected: One supplier row is returned with is_active = FALSE.
-- ROLLBACK restores is_active = TRUE.
BEGIN;

UPDATE public.suppliers
SET is_active = FALSE,
    updated_at = CURRENT_TIMESTAMP
WHERE name = 'Atlas Office Supplies'
  AND contact_email = 'sales@atlas-office.example'
  AND is_active = TRUE
RETURNING id, name, is_active;

-- Inspect the temporary value before rolling back.
SELECT id, name, is_active
FROM public.suppliers
WHERE name = 'Atlas Office Supplies';

ROLLBACK;

-- Verify that the supplier is active again.
SELECT id, name, is_active
FROM public.suppliers
WHERE name = 'Atlas Office Supplies';

-- ============================================================
-- DELETE safely inside transactions
-- ============================================================

-- Query 18: Temporarily delete one known product by its unique SKU and name.
-- Expected: One deleted row is returned.
-- ROLLBACK restores the product.
BEGIN;

DELETE FROM public.products
WHERE sku = 'SAFE-GLOVES-001'
  AND name = 'Industrial Safety Gloves'
RETURNING sku, name, category_id, unit_price;

-- Confirm the product is absent inside this transaction (expected: zero rows).
SELECT sku, name
FROM public.products
WHERE sku = 'SAFE-GLOVES-001';

ROLLBACK;

-- Verify that the product exists again after rollback (expected: one row).
SELECT sku, name, unit_price
FROM public.products
WHERE sku = 'SAFE-GLOVES-001';

-- Query 19: Temporarily delete one known supplier by name and contact email.
-- Expected: One deleted row is returned.
-- ROLLBACK restores the supplier.
BEGIN;

DELETE FROM public.suppliers
WHERE name = 'Harbor Safety Products'
  AND contact_email = 'orders@harbor-safety.example'
RETURNING id, name, contact_email;

-- Confirm the supplier is absent inside this transaction (expected: zero rows).
SELECT id, name
FROM public.suppliers
WHERE name = 'Harbor Safety Products';

ROLLBACK;

-- Verify that the supplier exists again after rollback (expected: one row).
SELECT id, name, contact_email
FROM public.suppliers
WHERE name = 'Harbor Safety Products';

-- End-state check: all eight seeded products and four seeded suppliers remain.
SELECT COUNT(*) AS seeded_product_count
FROM public.products
WHERE sku IN (
    'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
    'IT-LAPTOP-001', 'IT-MONITOR-001',
    'NET-SWITCH-001', 'NET-ROUTER-001',
    'SAFE-GLOVES-001', 'SAFE-HELMET-001'
);

SELECT COUNT(*) AS seeded_supplier_count
FROM public.suppliers
WHERE name IN (
    'Atlas Office Supplies',
    'Cedar IT Distribution',
    'Delta Network Systems',
    'Harbor Safety Products'
);

-- Expected end state: seeded_product_count = 8 and seeded_supplier_count = 4.