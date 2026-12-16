-- Run while connected to procurement_db, after:
--   001_core_tables.sql through 010_purchase_order_approvals.sql
--   004_seed_data.sql (four suppliers and eight products)
--   006_supplier_products.sql / 007_aggregate_queries.sql (ten supplier offers)
--   008_purchase_requisitions.sql
--   009_purchase_orders.sql
--   010_purchase_order_approvals.sql
--
-- Run this script BEFORE 013_advanced_queries.sql.
--
-- This script adds only workflow sample rows. It does NOT reinsert suppliers,
-- products, categories, or supplier_products offers.
-- Stable emails, fixed timestamps, NOT EXISTS checks, and the existing unique
-- constraints make the script safe to run again without duplicating its rows.
--
-- All accounts use an obviously non-authentic placeholder password_hash.
-- These rows are SQL-learning fixtures only and must never be used as real
-- application credentials.
--
-- Expected sample rows after the first successful run:
--   users: 5 (4 requesters + 1 approver)
--   purchase_requisitions: 4
--   purchase_requisition_items: 8
--   purchase_orders: 5
--   purchase_order_items: 9
--   purchase_order_approvals: 5
--
-- All monetary amounts are sample amounts in one consistent, unspecified
-- currency. The order-line price is copied from the supplier's current offer
-- into purchase_order_items.unit_price as the historical order price snapshot.

BEGIN;

-- Enforce the target database without a PL/pgSQL DO block.
CREATE TEMP TABLE d21_database_guard (
    actual_database TEXT NOT NULL
        CHECK (actual_database = 'procurement_db')
) ON COMMIT DROP;

INSERT INTO d21_database_guard (actual_database)
VALUES (current_database());

-- --------------------------------------------------------------------------
-- 1. Requester and approver fixtures.
-- users has no name or role column in the current practice schema, so these
-- accounts are distinguished by their stable email addresses.
-- --------------------------------------------------------------------------
INSERT INTO public.users (
    email,
    password_hash,
    is_active,
    created_at,
    updated_at
)
VALUES
    (
        'reporting-fixture.office.requester@example.invalid',
        'D21_SAMPLE_ONLY_NOT_A_REAL_PASSWORD_HASH',
        TRUE,
        TIMESTAMPTZ '2026-01-01 08:00:00+00',
        TIMESTAMPTZ '2026-01-01 08:00:00+00'
    ),
    (
        'reporting-fixture.it.requester@example.invalid',
        'D21_SAMPLE_ONLY_NOT_A_REAL_PASSWORD_HASH',
        TRUE,
        TIMESTAMPTZ '2026-01-01 08:00:00+00',
        TIMESTAMPTZ '2026-01-01 08:00:00+00'
    ),
    (
        'reporting-fixture.network.requester@example.invalid',
        'D21_SAMPLE_ONLY_NOT_A_REAL_PASSWORD_HASH',
        TRUE,
        TIMESTAMPTZ '2026-01-01 08:00:00+00',
        TIMESTAMPTZ '2026-01-01 08:00:00+00'
    ),
    (
        'reporting-fixture.safety.requester@example.invalid',
        'D21_SAMPLE_ONLY_NOT_A_REAL_PASSWORD_HASH',
        TRUE,
        TIMESTAMPTZ '2026-01-01 08:00:00+00',
        TIMESTAMPTZ '2026-01-01 08:00:00+00'
    ),
    (
        'reporting-fixture.approver@example.invalid',
        'D21_SAMPLE_ONLY_NOT_A_REAL_PASSWORD_HASH',
        TRUE,
        TIMESTAMPTZ '2026-01-01 08:00:00+00',
        TIMESTAMPTZ '2026-01-01 08:00:00+00'
    )
ON CONFLICT (email) DO NOTHING;

-- --------------------------------------------------------------------------
-- 2. Four approved requisitions.
-- Dates are intentionally fixed so the inserts and all child lookups remain
-- deterministic on repeat execution.
-- --------------------------------------------------------------------------
WITH seed_requisitions (
    requester_email,
    requisition_created_at
) AS (
    VALUES
        (
            'reporting-fixture.office.requester@example.invalid',
            TIMESTAMPTZ '2026-01-19 09:00:00+00'
        ),
        (
            'reporting-fixture.it.requester@example.invalid',
            TIMESTAMPTZ '2026-01-27 09:00:00+00'
        ),
        (
            'reporting-fixture.network.requester@example.invalid',
            TIMESTAMPTZ '2026-02-02 09:00:00+00'
        ),
        (
            'reporting-fixture.safety.requester@example.invalid',
            TIMESTAMPTZ '2026-02-17 09:00:00+00'
        )
)
INSERT INTO public.purchase_requisitions (
    requester_id,
    status,
    created_at,
    updated_at
)
SELECT
    u.id,
    'approved',
    seed.requisition_created_at,
    seed.requisition_created_at
FROM seed_requisitions AS seed
JOIN public.users AS u
    ON u.email = seed.requester_email
WHERE NOT EXISTS (
    SELECT 1
    FROM public.purchase_requisitions AS existing
    WHERE existing.requester_id = u.id
      AND existing.created_at = seed.requisition_created_at
);

-- --------------------------------------------------------------------------
-- 3. Requisition item lines.
-- Requisition IT contains 8 monitors and 2 laptops. The monitor quantity is
-- deliberately split between two Cedar purchase orders below (5 + 3).
-- --------------------------------------------------------------------------
WITH seed_requisition_items (
    requester_email,
    requisition_created_at,
    product_sku,
    requested_quantity
) AS (
    VALUES
        ('reporting-fixture.office.requester@example.invalid', TIMESTAMPTZ '2026-01-19 09:00:00+00', 'OFF-PAPER-A4-001', 10),
        ('reporting-fixture.office.requester@example.invalid', TIMESTAMPTZ '2026-01-19 09:00:00+00', 'OFF-CHAIR-001', 2),

        ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00', 'IT-MONITOR-001', 8),
        ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00', 'IT-LAPTOP-001', 2),

        ('reporting-fixture.network.requester@example.invalid', TIMESTAMPTZ '2026-02-02 09:00:00+00', 'NET-SWITCH-001', 3),
        ('reporting-fixture.network.requester@example.invalid', TIMESTAMPTZ '2026-02-02 09:00:00+00', 'NET-ROUTER-001', 2),

        ('reporting-fixture.safety.requester@example.invalid', TIMESTAMPTZ '2026-02-17 09:00:00+00', 'SAFE-HELMET-001', 20),
        ('reporting-fixture.safety.requester@example.invalid', TIMESTAMPTZ '2026-02-17 09:00:00+00', 'SAFE-GLOVES-001', 50)
)
INSERT INTO public.purchase_requisition_items (
    purchase_requisition_id,
    product_id,
    quantity
)
SELECT
    pr.id,
    p.id,
    seed.requested_quantity
FROM seed_requisition_items AS seed
JOIN public.users AS u
    ON u.email = seed.requester_email
JOIN public.purchase_requisitions AS pr
    ON pr.requester_id = u.id
   AND pr.created_at = seed.requisition_created_at
JOIN public.products AS p
    ON p.sku = seed.product_sku
ON CONFLICT (purchase_requisition_id, product_id) DO NOTHING;

-- --------------------------------------------------------------------------
-- 4. Five purchase-order headers, split by supplier.
-- The two Cedar orders fulfil the IT requisition in two deliveries/orders.
-- --------------------------------------------------------------------------
WITH seed_purchase_orders (
    requester_email,
    requisition_created_at,
    supplier_name,
    supplier_email,
    order_status,
    order_created_at
) AS (
    VALUES
        (
            'reporting-fixture.office.requester@example.invalid',
            TIMESTAMPTZ '2026-01-19 09:00:00+00',
            'Atlas Office Supplies',
            'sales@atlas-office.example',
            'approved',
            TIMESTAMPTZ '2026-01-20 10:00:00+00'
        ),
        (
            'reporting-fixture.it.requester@example.invalid',
            TIMESTAMPTZ '2026-01-27 09:00:00+00',
            'Cedar IT Distribution',
            'contact@cedar-it.example',
            'issued',
            TIMESTAMPTZ '2026-01-28 10:00:00+00'
        ),
        (
            'reporting-fixture.network.requester@example.invalid',
            TIMESTAMPTZ '2026-02-02 09:00:00+00',
            'Delta Network Systems',
            'sales@delta-network.example',
            'received',
            TIMESTAMPTZ '2026-02-03 10:00:00+00'
        ),
        (
            'reporting-fixture.safety.requester@example.invalid',
            TIMESTAMPTZ '2026-02-17 09:00:00+00',
            'Harbor Safety Products',
            'orders@harbor-safety.example',
            'partially_received',
            TIMESTAMPTZ '2026-02-18 10:00:00+00'
        ),
        (
            'reporting-fixture.it.requester@example.invalid',
            TIMESTAMPTZ '2026-01-27 09:00:00+00',
            'Cedar IT Distribution',
            'contact@cedar-it.example',
            'issued',
            TIMESTAMPTZ '2026-03-05 10:00:00+00'
        )
)
INSERT INTO public.purchase_orders (
    purchase_requisition_id,
    supplier_id,
    status,
    created_at,
    updated_at
)
SELECT
    pr.id,
    s.id,
    seed.order_status,
    seed.order_created_at,
    seed.order_created_at
FROM seed_purchase_orders AS seed
JOIN public.users AS u
    ON u.email = seed.requester_email
JOIN public.purchase_requisitions AS pr
    ON pr.requester_id = u.id
   AND pr.created_at = seed.requisition_created_at
JOIN public.suppliers AS s
    ON s.name = seed.supplier_name
   AND s.contact_email = seed.supplier_email
WHERE NOT EXISTS (
    SELECT 1
    FROM public.purchase_orders AS existing
    WHERE existing.purchase_requisition_id = pr.id
      AND existing.supplier_id = s.id
      AND existing.created_at = seed.order_created_at
);

-- --------------------------------------------------------------------------
-- 5. Nine purchase-order lines.
-- Every product/supplier pair is resolved through the existing supplier offer;
-- its offer price is copied into the order-line historical price snapshot.
-- --------------------------------------------------------------------------
WITH seed_order_items (
    requester_email,
    requisition_created_at,
    supplier_name,
    supplier_email,
    order_created_at,
    product_sku,
    ordered_quantity
) AS (
    VALUES
        ('reporting-fixture.office.requester@example.invalid', TIMESTAMPTZ '2026-01-19 09:00:00+00', 'Atlas Office Supplies', 'sales@atlas-office.example', TIMESTAMPTZ '2026-01-20 10:00:00+00', 'OFF-PAPER-A4-001', 10),
        ('reporting-fixture.office.requester@example.invalid', TIMESTAMPTZ '2026-01-19 09:00:00+00', 'Atlas Office Supplies', 'sales@atlas-office.example', TIMESTAMPTZ '2026-01-20 10:00:00+00', 'OFF-CHAIR-001', 2),

        ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00', 'Cedar IT Distribution', 'contact@cedar-it.example', TIMESTAMPTZ '2026-01-28 10:00:00+00', 'IT-MONITOR-001', 5),

        ('reporting-fixture.network.requester@example.invalid', TIMESTAMPTZ '2026-02-02 09:00:00+00', 'Delta Network Systems', 'sales@delta-network.example', TIMESTAMPTZ '2026-02-03 10:00:00+00', 'NET-SWITCH-001', 3),
        ('reporting-fixture.network.requester@example.invalid', TIMESTAMPTZ '2026-02-02 09:00:00+00', 'Delta Network Systems', 'sales@delta-network.example', TIMESTAMPTZ '2026-02-03 10:00:00+00', 'NET-ROUTER-001', 2),

        ('reporting-fixture.safety.requester@example.invalid', TIMESTAMPTZ '2026-02-17 09:00:00+00', 'Harbor Safety Products', 'orders@harbor-safety.example', TIMESTAMPTZ '2026-02-18 10:00:00+00', 'SAFE-HELMET-001', 20),
        ('reporting-fixture.safety.requester@example.invalid', TIMESTAMPTZ '2026-02-17 09:00:00+00', 'Harbor Safety Products', 'orders@harbor-safety.example', TIMESTAMPTZ '2026-02-18 10:00:00+00', 'SAFE-GLOVES-001', 50),

        ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00', 'Cedar IT Distribution', 'contact@cedar-it.example', TIMESTAMPTZ '2026-03-05 10:00:00+00', 'IT-LAPTOP-001', 2),
        ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00', 'Cedar IT Distribution', 'contact@cedar-it.example', TIMESTAMPTZ '2026-03-05 10:00:00+00', 'IT-MONITOR-001', 3)
)
INSERT INTO public.purchase_order_items (
    purchase_order_id,
    purchase_requisition_id,
    supplier_id,
    product_id,
    quantity,
    unit_price
)
SELECT
    po.id,
    pr.id,
    s.id,
    p.id,
    seed.ordered_quantity,
    sp.unit_price
FROM seed_order_items AS seed
JOIN public.users AS u
    ON u.email = seed.requester_email
JOIN public.purchase_requisitions AS pr
    ON pr.requester_id = u.id
   AND pr.created_at = seed.requisition_created_at
JOIN public.suppliers AS s
    ON s.name = seed.supplier_name
   AND s.contact_email = seed.supplier_email
JOIN public.purchase_orders AS po
    ON po.purchase_requisition_id = pr.id
   AND po.supplier_id = s.id
   AND po.created_at = seed.order_created_at
JOIN public.products AS p
    ON p.sku = seed.product_sku
JOIN public.supplier_products AS sp
    ON sp.supplier_id = s.id
   AND sp.product_id = p.id
ON CONFLICT (purchase_order_id, product_id) DO NOTHING;

-- --------------------------------------------------------------------------
-- 6. One approval event for each seeded purchase order.
-- All five orders have an approved decision; some have since progressed to
-- issued, partially_received, or received lifecycle states.
-- --------------------------------------------------------------------------
INSERT INTO public.purchase_order_approvals (
    purchase_order_id,
    approver_id,
    status,
    decided_at
)
SELECT
    po.id,
    approver.id,
    'approved',
    po.created_at + INTERVAL '30 minutes'
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.users AS approver
    ON approver.email = 'reporting-fixture.approver@example.invalid'
WHERE
    (requester.email, s.contact_email, po.created_at) IN (
        (
            'reporting-fixture.office.requester@example.invalid',
            'sales@atlas-office.example',
            TIMESTAMPTZ '2026-01-20 10:00:00+00'
        ),
        (
            'reporting-fixture.it.requester@example.invalid',
            'contact@cedar-it.example',
            TIMESTAMPTZ '2026-01-28 10:00:00+00'
        ),
        (
            'reporting-fixture.network.requester@example.invalid',
            'sales@delta-network.example',
            TIMESTAMPTZ '2026-02-03 10:00:00+00'
        ),
        (
            'reporting-fixture.safety.requester@example.invalid',
            'orders@harbor-safety.example',
            TIMESTAMPTZ '2026-02-18 10:00:00+00'
        ),
        (
            'reporting-fixture.it.requester@example.invalid',
            'contact@cedar-it.example',
            TIMESTAMPTZ '2026-03-05 10:00:00+00'
        )
    )
  AND NOT EXISTS (
      SELECT 1
      FROM public.purchase_order_approvals AS existing
      WHERE existing.purchase_order_id = po.id
        AND existing.approver_id = approver.id
        AND existing.status = 'approved'
        AND existing.decided_at = po.created_at + INTERVAL '30 minutes'
  );

-- --------------------------------------------------------------------------
-- 7. Assertions: fail and roll back the whole seed if any expected fixture
-- rows could not be created. Existing unrelated rows are not counted.
-- This uses a CHECK constraint instead of PL/pgSQL, so no dollar-quoted
-- DO block is needed. A failed assertion aborts this transaction.
-- --------------------------------------------------------------------------
CREATE TEMP TABLE d21_seed_assertion (
    passed BOOLEAN NOT NULL CHECK (passed),
    users_count BIGINT NOT NULL,
    requisitions_count BIGINT NOT NULL,
    requisition_items_count BIGINT NOT NULL,
    purchase_orders_count BIGINT NOT NULL,
    purchase_order_items_count BIGINT NOT NULL,
    approvals_count BIGINT NOT NULL
) ON COMMIT DROP;

WITH fixture_counts AS (
    SELECT
        (
            SELECT COUNT(*)
            FROM public.users
            WHERE email IN (
                'reporting-fixture.office.requester@example.invalid',
                'reporting-fixture.it.requester@example.invalid',
                'reporting-fixture.network.requester@example.invalid',
                'reporting-fixture.safety.requester@example.invalid',
                'reporting-fixture.approver@example.invalid'
            )
        ) AS users_count,
        (
            SELECT COUNT(*)
            FROM public.purchase_requisitions AS pr
            JOIN public.users AS u ON u.id = pr.requester_id
            WHERE (u.email, pr.created_at) IN (
                ('reporting-fixture.office.requester@example.invalid', TIMESTAMPTZ '2026-01-19 09:00:00+00'),
                ('reporting-fixture.it.requester@example.invalid', TIMESTAMPTZ '2026-01-27 09:00:00+00'),
                ('reporting-fixture.network.requester@example.invalid', TIMESTAMPTZ '2026-02-02 09:00:00+00'),
                ('reporting-fixture.safety.requester@example.invalid', TIMESTAMPTZ '2026-02-17 09:00:00+00')
            )
        ) AS requisitions_count,
        (
            SELECT COUNT(*)
            FROM public.purchase_requisition_items AS pri
            JOIN public.purchase_requisitions AS pr ON pr.id = pri.purchase_requisition_id
            JOIN public.users AS u ON u.id = pr.requester_id
            JOIN public.products AS p ON p.id = pri.product_id
            WHERE u.email LIKE 'reporting-fixture.%requester@example.invalid'
              AND p.sku IN (
                  'OFF-PAPER-A4-001', 'OFF-CHAIR-001',
                  'IT-MONITOR-001', 'IT-LAPTOP-001',
                  'NET-SWITCH-001', 'NET-ROUTER-001',
                  'SAFE-HELMET-001', 'SAFE-GLOVES-001'
              )
        ) AS requisition_items_count,
        (
            SELECT COUNT(*)
            FROM public.purchase_orders AS po
            JOIN public.suppliers AS sp ON sp.id = po.supplier_id
            WHERE (sp.contact_email, po.created_at) IN (
                ('sales@atlas-office.example', TIMESTAMPTZ '2026-01-20 10:00:00+00'),
                ('contact@cedar-it.example', TIMESTAMPTZ '2026-01-28 10:00:00+00'),
                ('sales@delta-network.example', TIMESTAMPTZ '2026-02-03 10:00:00+00'),
                ('orders@harbor-safety.example', TIMESTAMPTZ '2026-02-18 10:00:00+00'),
                ('contact@cedar-it.example', TIMESTAMPTZ '2026-03-05 10:00:00+00')
            )
        ) AS purchase_orders_count,
        (
            SELECT COUNT(*)
            FROM public.purchase_order_items AS poi
            JOIN public.purchase_orders AS po ON po.id = poi.purchase_order_id
            JOIN public.suppliers AS sp ON sp.id = po.supplier_id
            WHERE (sp.contact_email, po.created_at) IN (
                ('sales@atlas-office.example', TIMESTAMPTZ '2026-01-20 10:00:00+00'),
                ('contact@cedar-it.example', TIMESTAMPTZ '2026-01-28 10:00:00+00'),
                ('sales@delta-network.example', TIMESTAMPTZ '2026-02-03 10:00:00+00'),
                ('orders@harbor-safety.example', TIMESTAMPTZ '2026-02-18 10:00:00+00'),
                ('contact@cedar-it.example', TIMESTAMPTZ '2026-03-05 10:00:00+00')
            )
        ) AS purchase_order_items_count,
        (
            SELECT COUNT(*)
            FROM public.purchase_order_approvals AS poa
            JOIN public.purchase_orders AS po ON po.id = poa.purchase_order_id
            JOIN public.users AS approver ON approver.id = poa.approver_id
            WHERE approver.email = 'reporting-fixture.approver@example.invalid'
              AND poa.status = 'approved'
              AND poa.decided_at = po.created_at + INTERVAL '30 minutes'
              AND po.created_at IN (
                  TIMESTAMPTZ '2026-01-20 10:00:00+00',
                  TIMESTAMPTZ '2026-01-28 10:00:00+00',
                  TIMESTAMPTZ '2026-02-03 10:00:00+00',
                  TIMESTAMPTZ '2026-02-18 10:00:00+00',
                  TIMESTAMPTZ '2026-03-05 10:00:00+00'
              )
        ) AS approvals_count
)
INSERT INTO d21_seed_assertion (
    passed,
    users_count,
    requisitions_count,
    requisition_items_count,
    purchase_orders_count,
    purchase_order_items_count,
    approvals_count
)
SELECT
    users_count = 5
    AND requisitions_count = 4
    AND requisition_items_count = 8
    AND purchase_orders_count = 5
    AND purchase_order_items_count = 9
    AND approvals_count = 5,
    users_count,
    requisitions_count,
    requisition_items_count,
    purchase_orders_count,
    purchase_order_items_count,
    approvals_count
FROM fixture_counts;

SELECT
    'PASS: procurement reporting fixtures verified.' AS result,
    users_count,
    requisitions_count,
    requisition_items_count,
    purchase_orders_count,
    purchase_order_items_count,
    approvals_count
FROM d21_seed_assertion;
COMMIT;

-- Final database counts. These include any unrelated rows already in the tables.
SELECT 'users' AS table_name, COUNT(*) AS row_count FROM public.users
UNION ALL
SELECT 'purchase_requisitions', COUNT(*) FROM public.purchase_requisitions
UNION ALL
SELECT 'purchase_requisition_items', COUNT(*) FROM public.purchase_requisition_items
UNION ALL
SELECT 'purchase_orders', COUNT(*) FROM public.purchase_orders
UNION ALL
SELECT 'purchase_order_items', COUNT(*) FROM public.purchase_order_items
UNION ALL
SELECT 'purchase_order_approvals', COUNT(*) FROM public.purchase_order_approvals
ORDER BY table_name;

-- Expected order totals for manual reconciliation:
-- Atlas Office Supplies:       7,950.00
-- Cedar IT Distribution:     105,400.00 (two orders)
-- Delta Network Systems:      46,300.00
-- Harbor Safety Products:     12,400.00
-- Overall committed order value: 172,050.00
