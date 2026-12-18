-- Assumptions:
--   * A supplier has an order if at least one row for it exists in
--     public.purchase_orders, regardless of the order's current status.
--   * "Above average price" compares products.unit_price against the average
--     unit_price across all rows in public.products.

/* -------------------------------------------------------------------------
   1. Suppliers with no purchase orders — correlated NOT EXISTS subquery.
   ------------------------------------------------------------------------- */
SELECT
    s.id,
    s.name,
    s.contact_email,
    s.is_active
FROM public.suppliers AS s
WHERE NOT EXISTS (
    SELECT 1
    FROM public.purchase_orders AS po
    WHERE po.supplier_id = s.id
)
ORDER BY s.name, s.id;

/* -------------------------------------------------------------------------
   2. Suppliers with no purchase orders — CTE alternative.
   ------------------------------------------------------------------------- */
WITH suppliers_with_orders AS (
    SELECT DISTINCT po.supplier_id
    FROM public.purchase_orders AS po
)
SELECT
    s.id,
    s.name,
    s.contact_email,
    s.is_active
FROM public.suppliers AS s
LEFT JOIN suppliers_with_orders AS swo
    ON swo.supplier_id = s.id
WHERE swo.supplier_id IS NULL
ORDER BY s.name, s.id;

/* -------------------------------------------------------------------------
   3. Products priced above the average — scalar subquery.
   ------------------------------------------------------------------------- */
SELECT
    p.id,
    p.sku,
    p.name,
    p.unit_price
FROM public.products AS p
WHERE p.unit_price > (
    SELECT AVG(p_average.unit_price)
    FROM public.products AS p_average
)
ORDER BY p.unit_price DESC, p.name, p.id;

/* -------------------------------------------------------------------------
   4. Products priced above the average — CTE alternative.
   Includes the calculated average in the result for comparison.
   ------------------------------------------------------------------------- */
WITH average_product_price AS (
    SELECT AVG(p.unit_price) AS average_unit_price
    FROM public.products AS p
)
SELECT
    p.id,
    p.sku,
    p.name,
    p.unit_price,
    avg_price.average_unit_price
FROM public.products AS p
CROSS JOIN average_product_price AS avg_price
WHERE p.unit_price > avg_price.average_unit_price
ORDER BY p.unit_price DESC, p.name, p.id;
