-- This version intentionally returns ONE result set with TWO rows:
--   1. Suppliers with no purchase orders.
--   2. Products priced above the average product price.
--
-- Each row reports PASS/FAIL, mismatch_count, the result count from both
-- approaches, and a JSON preview of the expected records.
-- No application data is inserted, updated, or deleted.

WITH
/* -------------------------------------------------------------------------
   A. Suppliers with no purchase orders
   ------------------------------------------------------------------------- */
suppliers_not_exists AS (
    SELECT s.id
    FROM public.suppliers AS s
    WHERE NOT EXISTS (
        SELECT 1
        FROM public.purchase_orders AS po
        WHERE po.supplier_id = s.id
    )
),
suppliers_with_orders AS (
    SELECT DISTINCT po.supplier_id
    FROM public.purchase_orders AS po
),
suppliers_cte AS (
    SELECT s.id
    FROM public.suppliers AS s
    LEFT JOIN suppliers_with_orders AS swo
        ON swo.supplier_id = s.id
    WHERE swo.supplier_id IS NULL
),
suppliers_left_join_expected AS (
    SELECT s.id
    FROM public.suppliers AS s
    LEFT JOIN public.purchase_orders AS po
        ON po.supplier_id = s.id
    WHERE po.id IS NULL
),
supplier_mismatches AS (
    SELECT 'NOT EXISTS vs CTE'::TEXT AS comparison, diff.id AS entity_id
    FROM (
        (SELECT id FROM suppliers_not_exists
         EXCEPT
         SELECT id FROM suppliers_cte)
        UNION ALL
        (SELECT id FROM suppliers_cte
         EXCEPT
         SELECT id FROM suppliers_not_exists)
    ) AS diff

    UNION ALL

    SELECT 'NOT EXISTS vs direct LEFT JOIN'::TEXT, diff.id
    FROM (
        (SELECT id FROM suppliers_not_exists
         EXCEPT
         SELECT id FROM suppliers_left_join_expected)
        UNION ALL
        (SELECT id FROM suppliers_left_join_expected
         EXCEPT
         SELECT id FROM suppliers_not_exists)
    ) AS diff
),
supplier_summary AS (
    SELECT
        'Suppliers with no purchase orders'::TEXT AS requirement,
        CASE WHEN COUNT(sm.entity_id) = 0 THEN 'PASS' ELSE 'FAIL' END::TEXT AS status,
        COUNT(sm.entity_id)::BIGINT AS mismatch_count,
        (SELECT COUNT(*) FROM suppliers_not_exists)::BIGINT AS method_a_count,
        (SELECT COUNT(*) FROM suppliers_cte)::BIGINT AS method_b_count,
        NULL::NUMERIC AS average_unit_price,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'supplier_id', s.id,
                        'name', s.name,
                        'contact_email', s.contact_email,
                        'is_active', s.is_active
                    ) ORDER BY s.name, s.id
                )
                FROM suppliers_not_exists AS result
                JOIN public.suppliers AS s ON s.id = result.id
            ),
            '[]'::JSONB
        ) AS result_preview,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'comparison', mismatches.comparison,
                        'supplier_id', mismatches.entity_id
                    ) ORDER BY mismatches.comparison, mismatches.entity_id
                )
                FROM supplier_mismatches AS mismatches
            ),
            '[]'::JSONB
        ) AS mismatch_details
    FROM supplier_mismatches AS sm
),

/* -------------------------------------------------------------------------
   B. Products priced above the average product price
   ------------------------------------------------------------------------- */
average_product_price AS (
    SELECT AVG(p.unit_price) AS average_unit_price
    FROM public.products AS p
),
products_scalar AS (
    SELECT p.id
    FROM public.products AS p
    WHERE p.unit_price > (
        SELECT AVG(p_average.unit_price)
        FROM public.products AS p_average
    )
),
products_cte AS (
    SELECT p.id
    FROM public.products AS p
    CROSS JOIN average_product_price AS avg_price
    WHERE p.unit_price > avg_price.average_unit_price
),
-- Independent expected set using a window average.
products_window_expected AS (
    SELECT priced.id
    FROM (
        SELECT
            p.id,
            p.unit_price,
            AVG(p.unit_price) OVER () AS window_average_price
        FROM public.products AS p
    ) AS priced
    WHERE priced.unit_price > priced.window_average_price
),
product_mismatches AS (
    SELECT 'Scalar subquery vs CTE'::TEXT AS comparison, diff.id AS entity_id
    FROM (
        (SELECT id FROM products_scalar
         EXCEPT
         SELECT id FROM products_cte)
        UNION ALL
        (SELECT id FROM products_cte
         EXCEPT
         SELECT id FROM products_scalar)
    ) AS diff

    UNION ALL

    SELECT 'Scalar subquery vs window-average expectation'::TEXT, diff.id
    FROM (
        (SELECT id FROM products_scalar
         EXCEPT
         SELECT id FROM products_window_expected)
        UNION ALL
        (SELECT id FROM products_window_expected
         EXCEPT
         SELECT id FROM products_scalar)
    ) AS diff
),
product_summary AS (
    SELECT
        'Products priced above average'::TEXT AS requirement,
        CASE WHEN COUNT(pm.entity_id) = 0 THEN 'PASS' ELSE 'FAIL' END::TEXT AS status,
        COUNT(pm.entity_id)::BIGINT AS mismatch_count,
        (SELECT COUNT(*) FROM products_scalar)::BIGINT AS method_a_count,
        (SELECT COUNT(*) FROM products_cte)::BIGINT AS method_b_count,
        (SELECT average_unit_price FROM average_product_price) AS average_unit_price,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'product_id', p.id,
                        'sku', p.sku,
                        'name', p.name,
                        'unit_price', p.unit_price,
                        'average_unit_price', avg_price.average_unit_price
                    ) ORDER BY p.unit_price DESC, p.name, p.id
                )
                FROM products_scalar AS result
                JOIN public.products AS p ON p.id = result.id
                CROSS JOIN average_product_price AS avg_price
            ),
            '[]'::JSONB
        ) AS result_preview,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'comparison', mismatches.comparison,
                        'product_id', mismatches.entity_id
                    ) ORDER BY mismatches.comparison, mismatches.entity_id
                )
                FROM product_mismatches AS mismatches
            ),
            '[]'::JSONB
        ) AS mismatch_details
    FROM product_mismatches AS pm
)

/* -------------------------------------------------------------------------
   ONE final result set: expect two rows, both with PASS and mismatch_count 0.
   ------------------------------------------------------------------------- */
SELECT
    requirement,
    status,
    mismatch_count,
    method_a_count,
    method_b_count,
    average_unit_price,
    result_preview,
    mismatch_details
FROM supplier_summary

UNION ALL

SELECT
    requirement,
    status,
    mismatch_count,
    method_a_count,
    method_b_count,
    average_unit_price,
    result_preview,
    mismatch_details
FROM product_summary

ORDER BY requirement;
