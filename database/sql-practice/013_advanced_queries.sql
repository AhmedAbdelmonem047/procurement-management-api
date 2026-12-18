-- Prerequisites:
--   001_core_tables.sql through 010_purchase_order_approvals.sql
--   004_seed_data.sql (for the sample supplier/product master data)
--   006_supplier_products.sql
--   008_purchase_requisitions.sql
--   009_purchase_orders.sql
--   010_purchase_order_approvals.sql
--
-- Run while connected to procurement_db. All queries in this file are read-only.
--
-- Monetary-value assumptions:
--   * The schema does not define a currency. Treat all amounts as one consistent
--     sample currency and do not add a currency symbol to report output.
--   * purchase_order_items.unit_price is the agreed price snapshot for the order
--     line. Historical order values must use this column, not today's
--     products.unit_price or supplier_products.unit_price.
--   * "Committed order value" includes approved, issued, partially_received,
--     and received purchase orders. Draft, pending_approval, rejected, and
--     cancelled orders are excluded from committed-spend analytics.
--   * This is order value, not cash paid or invoiced spend; the practice schema
--     does not yet contain invoices or payment transactions.
/* ========================================================================== 
 PURCHASE-ORDER JOINS AND ORDER-ITEM DETAILS
 ========================================================================== */
/* --------------------------------------------------------------------------
 Query 1: Detailed purchase-order lines with supplier and product details.
 
 LEFT JOIN keeps a purchase-order header visible even when it has no items
 yet (for example, a newly created draft order).
 -------------------------------------------------------------------------- */
SELECT
    po.id AS purchase_order_id,
    po.purchase_requisition_id,
    s.id AS supplier_id,
    s.name AS supplier_name,
    po.status AS order_status,
    po.created_at AS order_created_at,
    poi.id AS purchase_order_item_id,
    p.id AS product_id,
    p.sku AS product_sku,
    p.name AS product_name,
    c.name AS category_name,
    poi.quantity,
    poi.unit_price AS agreed_unit_price,
    (poi.quantity :: NUMERIC * poi.unit_price) :: NUMERIC(14, 2) AS line_total
FROM
    public.purchase_orders AS po
    JOIN public.suppliers AS s ON s.id = po.supplier_id
    LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
    LEFT JOIN public.products AS p ON p.id = poi.product_id
    LEFT JOIN public.categories AS c ON c.id = p.category_id
ORDER BY
    po.created_at DESC,
    po.id DESC,
    poi.id ASC;

/* --------------------------------------------------------------------------
 Query 2: One summary row per purchase order.
 
 The LEFT JOIN retains orders with no order lines. The total is calculated
 from the agreed order-line price snapshots and is not stored separately.
 -------------------------------------------------------------------------- */
SELECT
    po.id AS purchase_order_id,
    po.purchase_requisition_id,
    s.id AS supplier_id,
    s.name AS supplier_name,
    po.status AS order_status,
    po.created_at AS order_created_at,
    COUNT(poi.id) AS order_item_count,
    COALESCE(SUM(poi.quantity), 0) :: BIGINT AS total_quantity,
    COALESCE(
        SUM(poi.quantity :: NUMERIC * poi.unit_price),
        0 :: NUMERIC
    ) :: NUMERIC(14, 2) AS order_total
FROM
    public.purchase_orders AS po
    JOIN public.suppliers AS s ON s.id = po.supplier_id
    LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
GROUP BY
    po.id,
    po.purchase_requisition_id,
    s.id,
    s.name,
    po.status,
    po.created_at
ORDER BY
    po.created_at DESC,
    po.id DESC;

/* ========================================================================== 
 SUPPLIER SPENDING AND ORDER-HISTORY REPORTS
 ========================================================================== */
/* --------------------------------------------------------------------------
 Query 3: Supplier committed-spending summary.
 
 All suppliers remain in the report, including suppliers with no committed
 orders. Status filtering belongs in the JOIN condition so it does not turn
 the LEFT JOIN into an effective INNER JOIN.
 -------------------------------------------------------------------------- */
SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    COUNT(DISTINCT po.id) AS committed_order_count,
    COUNT(poi.id) AS committed_order_item_count,
    COALESCE(SUM(poi.quantity), 0) :: BIGINT AS committed_units_ordered,
    COALESCE(
        SUM(poi.quantity :: NUMERIC * poi.unit_price),
        0 :: NUMERIC
    ) :: NUMERIC(14, 2) AS committed_order_value,
    MIN(po.created_at) AS first_committed_order_at,
    MAX(po.created_at) AS latest_committed_order_at
FROM
    public.suppliers AS s
    LEFT JOIN public.purchase_orders AS po ON po.supplier_id = s.id
    AND po.status IN (
        'approved',
        'issued',
        'partially_received',
        'received'
    )
    LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
GROUP BY
    s.id,
    s.name
ORDER BY
    committed_order_value DESC,
    s.name,
    s.id;

/* --------------------------------------------------------------------------
 Query 4: Supplier order-history report (one row per purchase order).
 
 This includes every order status, including drafts and cancelled orders,
 because it is a history report rather than a committed-spending report.
 The order-line and approval CTEs aggregate their child rows separately to
 prevent a join between two one-to-many relationships from multiplying totals.
 -------------------------------------------------------------------------- */
WITH order_totals AS (
    SELECT
        po.id AS purchase_order_id,
        COUNT(poi.id) AS order_item_count,
        COALESCE(SUM(poi.quantity), 0) :: BIGINT AS total_quantity,
        COALESCE(
            SUM(poi.quantity :: NUMERIC * poi.unit_price),
            0 :: NUMERIC
        ) :: NUMERIC(14, 2) AS order_total
    FROM
        public.purchase_orders AS po
        LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
    GROUP BY
        po.id
),
approval_totals AS (
    SELECT
        poa.purchase_order_id,
        COUNT(*) AS approval_decision_count,
        MAX(poa.decided_at) AS latest_approval_decided_at
    FROM
        public.purchase_order_approvals AS poa
    GROUP BY
        poa.purchase_order_id
)
SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    po.id AS purchase_order_id,
    po.purchase_requisition_id,
    u.id AS requester_id,
    u.email AS requester_email,
    po.status AS order_status,
    po.created_at AS order_created_at,
    ot.order_item_count,
    ot.total_quantity,
    ot.order_total,
    COALESCE(appr.approval_decision_count, 0) AS approval_decision_count,
    appr.latest_approval_decided_at
FROM
    public.purchase_orders AS po
    JOIN public.suppliers AS s ON s.id = po.supplier_id
    JOIN public.purchase_requisitions AS pr ON pr.id = po.purchase_requisition_id
    JOIN public.users AS u ON u.id = pr.requester_id
    JOIN order_totals AS ot ON ot.purchase_order_id = po.id
    LEFT JOIN approval_totals AS appr ON appr.purchase_order_id = po.id
ORDER BY
    s.name,
    po.created_at DESC,
    po.id DESC;

/* ========================================================================== 
 RANKING, ROW_NUMBER, AND RUNNING PROCUREMENT TOTALS
 ========================================================================== */
/* --------------------------------------------------------------------------
 Query 5: Rank suppliers by committed order value.
 
 RANK gives tied suppliers the same rank and leaves gaps after ties.
 DENSE_RANK gives tied suppliers the same rank without gaps.
 ROW_NUMBER provides a unique display position using supplier_id as a
 deterministic tie-breaker.
 -------------------------------------------------------------------------- */
WITH supplier_spending AS (
    SELECT
        s.id AS supplier_id,
        s.name AS supplier_name,
        COUNT(DISTINCT po.id) AS committed_order_count,
        COALESCE(
            SUM(poi.quantity :: NUMERIC * poi.unit_price),
            0 :: NUMERIC
        ) :: NUMERIC(14, 2) AS committed_order_value
    FROM
        public.suppliers AS s
        LEFT JOIN public.purchase_orders AS po ON po.supplier_id = s.id
        AND po.status IN (
            'approved',
            'issued',
            'partially_received',
            'received'
        )
        LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
    GROUP BY
        s.id,
        s.name
)
SELECT
    supplier_id,
    supplier_name,
    committed_order_count,
    committed_order_value,
    ROW_NUMBER() OVER (
        ORDER BY
            committed_order_value DESC,
            supplier_id
    ) AS display_position,
    RANK() OVER (
        ORDER BY
            committed_order_value DESC
    ) AS spending_rank,
    DENSE_RANK() OVER (
        ORDER BY
            committed_order_value DESC
    ) AS dense_spending_rank
FROM
    supplier_spending
ORDER BY
    spending_rank,
    supplier_id;

/* --------------------------------------------------------------------------
 Query 6: The three most recent purchase orders for each supplier.
 
 ROW_NUMBER restarts for each supplier. The order ID breaks timestamp ties
 so the selected rows remain deterministic.
 -------------------------------------------------------------------------- */
WITH order_totals AS (
    SELECT
        po.id AS purchase_order_id,
        po.supplier_id,
        po.status,
        po.created_at,
        COUNT(poi.id) AS order_item_count,
        COALESCE(SUM(poi.quantity), 0) :: BIGINT AS total_quantity,
        COALESCE(
            SUM(poi.quantity :: NUMERIC * poi.unit_price),
            0 :: NUMERIC
        ) :: NUMERIC(14, 2) AS order_total
    FROM
        public.purchase_orders AS po
        LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
    GROUP BY
        po.id,
        po.supplier_id,
        po.status,
        po.created_at
),
ranked_orders AS (
    SELECT
        ot.*,
        ROW_NUMBER() OVER (
            PARTITION BY ot.supplier_id
            ORDER BY
                ot.created_at DESC,
                ot.purchase_order_id DESC
        ) AS supplier_order_recency
    FROM
        order_totals AS ot
)
SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    ro.purchase_order_id,
    ro.status AS order_status,
    ro.created_at AS order_created_at,
    ro.order_item_count,
    ro.total_quantity,
    ro.order_total,
    ro.supplier_order_recency
FROM
    ranked_orders AS ro
    JOIN public.suppliers AS s ON s.id = ro.supplier_id
WHERE
    ro.supplier_order_recency <= 3
ORDER BY
    s.name,
    ro.supplier_order_recency;

/* --------------------------------------------------------------------------
 Query 7: Running committed order value for each supplier over time.
 
 Each row is one purchase order. The running total accumulates that
 supplier's committed order value in chronological order. The explicit
 ROWS frame and order-ID tie-breaker make the cumulative calculation clear
 and deterministic when timestamps are equal.
 -------------------------------------------------------------------------- */
WITH committed_order_totals AS (
    SELECT
        po.id AS purchase_order_id,
        po.supplier_id,
        po.status,
        po.created_at,
        COALESCE(
            SUM(poi.quantity :: NUMERIC * poi.unit_price),
            0 :: NUMERIC
        ) :: NUMERIC(14, 2) AS order_total
    FROM
        public.purchase_orders AS po
        LEFT JOIN public.purchase_order_items AS poi ON poi.purchase_order_id = po.id
    WHERE
        po.status IN (
            'approved',
            'issued',
            'partially_received',
            'received'
        )
    GROUP BY
        po.id,
        po.supplier_id,
        po.status,
        po.created_at
),
supplier_running_totals AS (
    SELECT
        cot.*,
        (
            SUM(cot.order_total) OVER (
                PARTITION BY cot.supplier_id
                ORDER BY
                    cot.created_at,
                    cot.purchase_order_id ROWS BETWEEN UNBOUNDED PRECEDING
                    AND CURRENT ROW
            )
        ) :: NUMERIC(14, 2) AS cumulative_committed_order_value
    FROM
        committed_order_totals AS cot
)
SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    srt.purchase_order_id,
    srt.status AS order_status,
    srt.created_at AS order_created_at,
    srt.order_total,
    srt.cumulative_committed_order_value
FROM
    supplier_running_totals AS srt
    JOIN public.suppliers AS s ON s.id = srt.supplier_id
ORDER BY
    s.name,
    srt.created_at,
    srt.purchase_order_id;