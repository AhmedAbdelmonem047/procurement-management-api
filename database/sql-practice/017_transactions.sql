-- PostgreSQL transaction exercises for procurement approval and receiving.
-- Run while connected to procurement_db.
--
-- Dependencies:
--   001_core_tables.sql / 002_constraints.sql
--   004_seed_data.sql and 006_supplier_products.sql
--   008_purchase_requisitions.sql
--   009_purchase_orders.sql
--   010_purchase_order_approvals.sql
--   014_procurement_workflow_seed.sql
--   016_receiving_inventory.sql
--
-- The examples use stable procurement reporting fixture users, suppliers, products, and orders.
-- A dedicated TRANSACTION-PRACTICE approval requisition/order is created below so approval
-- exercises do not mutate the reporting fixtures from REPORTING-FIXTURE.
--
-- Important:
--   * Run the fixture setup first.
--   * Run each transaction exercise as a separate block.
--   * COMMIT examples permanently write their changes. ROLLBACK examples
--     deliberately show the intermediate state, then undo every write.
--   * Cross-row over-receipt checks and atomic movement/balance maintenance
--     are demonstrated in the transaction; the schema does not use triggers.

-- ============================================================================
-- 0. PRACTICE FIXTURE SETUP
-- ============================================================================
-- Creates one dedicated pending-approval purchase order for the approval
-- examples. Re-running this setup resets ONLY this TRANSACTION-PRACTICE practice order to
-- pending_approval. Its approval history is intentionally retained, which
-- demonstrates that approval decisions are historical events.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE email = 'reporting-fixture.it.requester@example.invalid'
    ) THEN
        RAISE EXCEPTION
            'Missing reporting requester fixture. Run 014_procurement_workflow_seed.sql first.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE email = 'reporting-fixture.approver@example.invalid'
    ) THEN
        RAISE EXCEPTION
            'Missing reporting approver fixture. Run 014_procurement_workflow_seed.sql first.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.suppliers AS s
        JOIN public.supplier_products AS sp
            ON sp.supplier_id = s.id
        JOIN public.products AS p
            ON p.id = sp.product_id
        WHERE s.contact_email = 'contact@cedar-it.example'
          AND p.sku = 'IT-LAPTOP-001'
    ) THEN
        RAISE EXCEPTION
            'Missing Cedar laptop supplier offer. Run 004_seed_data.sql and 006_supplier_products.sql first.';
    END IF;
END;
$$;

BEGIN;

-- Create a separate TRANSACTION-PRACTICE requisition for one laptop.
INSERT INTO public.purchase_requisitions (
    requester_id,
    status,
    created_at,
    updated_at
)
SELECT
    u.id,
    'approved',
    TIMESTAMPTZ '2026-04-01 09:00:00+00',
    TIMESTAMPTZ '2026-04-01 09:00:00+00'
FROM public.users AS u
WHERE u.email = 'reporting-fixture.it.requester@example.invalid'
  AND NOT EXISTS (
      SELECT 1
      FROM public.purchase_requisitions AS existing
      WHERE existing.requester_id = u.id
        AND existing.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  );

INSERT INTO public.purchase_requisition_items (
    purchase_requisition_id,
    product_id,
    quantity
)
SELECT
    pr.id,
    p.id,
    1
FROM public.purchase_requisitions AS pr
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.products AS p
    ON p.sku = 'IT-LAPTOP-001'
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
ON CONFLICT (purchase_requisition_id, product_id) DO UPDATE
SET quantity = EXCLUDED.quantity;

-- Create a dedicated purchase order that starts in pending_approval.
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
    'pending_approval',
    TIMESTAMPTZ '2026-04-01 10:00:00+00',
    TIMESTAMPTZ '2026-04-01 10:00:00+00'
FROM public.purchase_requisitions AS pr
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.contact_email = 'contact@cedar-it.example'
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND NOT EXISTS (
      SELECT 1
      FROM public.purchase_orders AS existing
      WHERE existing.purchase_requisition_id = pr.id
        AND existing.supplier_id = s.id
        AND existing.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  );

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
    po.purchase_requisition_id,
    po.supplier_id,
    p.id,
    1,
    sp.unit_price
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.products AS p
    ON p.sku = 'IT-LAPTOP-001'
JOIN public.supplier_products AS sp
    ON sp.supplier_id = s.id
   AND sp.product_id = p.id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
ON CONFLICT (purchase_order_id, product_id) DO UPDATE
SET
    quantity = EXCLUDED.quantity,
    unit_price = EXCLUDED.unit_price;

-- Reset only the dedicated TRANSACTION-PRACTICE practice order, not any REPORTING-FIXTURE reporting order.
UPDATE public.purchase_orders AS po
SET
    status = 'pending_approval',
    updated_at = CURRENT_TIMESTAMP
FROM public.purchase_requisitions AS pr,
     public.users AS requester,
     public.suppliers AS s
WHERE po.purchase_requisition_id = pr.id
  AND requester.id = pr.requester_id
  AND s.id = po.supplier_id
  AND requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.purchase_orders AS po
        JOIN public.purchase_requisitions AS pr
            ON pr.id = po.purchase_requisition_id
        JOIN public.users AS requester
            ON requester.id = pr.requester_id
        JOIN public.suppliers AS s
            ON s.id = po.supplier_id
        JOIN public.purchase_order_items AS poi
            ON poi.purchase_order_id = po.id
        JOIN public.products AS p
            ON p.id = poi.product_id
        WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
          AND s.contact_email = 'contact@cedar-it.example'
          AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
          AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
          AND po.status = 'pending_approval'
          AND p.sku = 'IT-LAPTOP-001'
          AND poi.quantity = 1
    ) THEN
        RAISE EXCEPTION 'TRANSACTION-PRACTICE approval practice order could not be prepared.';
    END IF;
END;
$$;

COMMIT;

-- Inspect the approval fixture before continuing.
SELECT
    po.id AS purchase_order_id,
    po.status,
    s.name AS supplier,
    p.sku,
    poi.quantity,
    poi.unit_price
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = po.id
JOIN public.products AS p
    ON p.id = poi.product_id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00';


-- ============================================================================
-- 1. APPROVAL TRANSACTION — COMMIT
-- ============================================================================
-- The purchase-order status change and approval-history insert belong to the
-- same transaction. If either write fails, neither should be committed.

BEGIN;

-- Lock the target order so a concurrent approval attempt cannot make a
-- decision against a stale pending_approval state.
SELECT po.id, po.status
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
FOR UPDATE OF po;

UPDATE public.purchase_orders AS po
SET
    status = 'approved',
    updated_at = CURRENT_TIMESTAMP
FROM public.purchase_requisitions AS pr,
     public.users AS requester,
     public.suppliers AS s
WHERE po.purchase_requisition_id = pr.id
  AND requester.id = pr.requester_id
  AND s.id = po.supplier_id
  AND requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  AND po.status = 'pending_approval';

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
    TIMESTAMPTZ '2026-04-01 11:00:00+00'
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.users AS approver
    ON approver.email = 'reporting-fixture.approver@example.invalid'
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  AND po.status = 'approved'
  AND NOT EXISTS (
      SELECT 1
      FROM public.purchase_order_approvals AS existing
      WHERE existing.purchase_order_id = po.id
        AND existing.approver_id = approver.id
        AND existing.status = 'approved'
        AND existing.decided_at = TIMESTAMPTZ '2026-04-01 11:00:00+00'
  );

SELECT
    po.id AS purchase_order_id,
    po.status AS order_status,
    poa.status AS decision,
    approver.email AS approved_by,
    poa.decided_at
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
LEFT JOIN public.purchase_order_approvals AS poa
    ON poa.purchase_order_id = po.id
   AND poa.decided_at = TIMESTAMPTZ '2026-04-01 11:00:00+00'
LEFT JOIN public.users AS approver
    ON approver.id = poa.approver_id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00';

COMMIT;

-- Expected committed result: the TRANSACTION-PRACTICE practice PO is approved and has the
-- approved decision dated 2026-04-01 11:00:00+00.


-- ============================================================================
-- 2. APPROVAL TRANSACTION — ROLLBACK
-- ============================================================================
-- Simulate a later approval round. The order is temporarily reopened, a
-- rejection is recorded, and the order is marked rejected. ROLLBACK restores
-- the previously committed approved state and removes this round's decision.

BEGIN;

SELECT po.id, po.status
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
FOR UPDATE OF po;

UPDATE public.purchase_orders AS po
SET
    status = 'pending_approval',
    updated_at = CURRENT_TIMESTAMP
FROM public.purchase_requisitions AS pr,
     public.users AS requester,
     public.suppliers AS s
WHERE po.purchase_requisition_id = pr.id
  AND requester.id = pr.requester_id
  AND s.id = po.supplier_id
  AND requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  AND po.status = 'approved';

INSERT INTO public.purchase_order_approvals (
    purchase_order_id,
    approver_id,
    status,
    decided_at
)
SELECT
    po.id,
    approver.id,
    'rejected',
    TIMESTAMPTZ '2026-04-01 12:00:00+00'
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.users AS approver
    ON approver.email = 'reporting-fixture.approver@example.invalid'
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  AND po.status = 'pending_approval';

UPDATE public.purchase_orders AS po
SET
    status = 'rejected',
    updated_at = CURRENT_TIMESTAMP
FROM public.purchase_requisitions AS pr,
     public.users AS requester,
     public.suppliers AS s
WHERE po.purchase_requisition_id = pr.id
  AND requester.id = pr.requester_id
  AND s.id = po.supplier_id
  AND requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
  AND po.status = 'pending_approval';

-- Inside the transaction, the temporary state is rejected.
SELECT po.id, po.status AS temporary_order_status, poa.status AS temporary_decision
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
LEFT JOIN public.purchase_order_approvals AS poa
    ON poa.purchase_order_id = po.id
   AND poa.decided_at = TIMESTAMPTZ '2026-04-01 12:00:00+00'
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00';

ROLLBACK;

-- Expected after ROLLBACK: order_status remains approved and the 12:00 rejected
-- decision does not exist. The 11:00 approved decision remains in history.
SELECT
    po.id AS purchase_order_id,
    po.status AS persisted_order_status,
    COUNT(*) FILTER (
        WHERE poa.decided_at = TIMESTAMPTZ '2026-04-01 11:00:00+00'
          AND poa.status = 'approved'
    ) AS committed_approval_count,
    COUNT(*) FILTER (
        WHERE poa.decided_at = TIMESTAMPTZ '2026-04-01 12:00:00+00'
          AND poa.status = 'rejected'
    ) AS rolled_back_rejection_count
FROM public.purchase_orders AS po
JOIN public.purchase_requisitions AS pr
    ON pr.id = po.purchase_requisition_id
JOIN public.users AS requester
    ON requester.id = pr.requester_id
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
LEFT JOIN public.purchase_order_approvals AS poa
    ON poa.purchase_order_id = po.id
WHERE requester.email = 'reporting-fixture.it.requester@example.invalid'
  AND s.contact_email = 'contact@cedar-it.example'
  AND pr.created_at = TIMESTAMPTZ '2026-04-01 09:00:00+00'
  AND po.created_at = TIMESTAMPTZ '2026-04-01 10:00:00+00'
GROUP BY po.id, po.status;


-- ============================================================================
-- 3. GOODS RECEIPT + INVENTORY TRANSACTION — COMMIT
-- ============================================================================
-- Receive 2 accepted and 1 rejected monitor from the Cedar order dated
-- 2026-01-28. Its order line is for 5 monitors. Only accepted quantity (+2)
-- creates an inventory receipt movement. Accepted + rejected (3) counts
-- toward completion of the ordered quantity.
--
-- The idempotency record, receipt, receipt line, movement, balance upsert,
-- receipt posting, and purchase-order status update commit together.

-- Lock the order line and inspect the outstanding quantity. Every receipt
-- writer for this order line should take the same lock before checking the
-- cross-row total; the lock serializes competing partial-receipt attempts.
BEGIN;

SELECT
    po.id AS purchase_order_id,
    poi.id AS purchase_order_item_id,
    p.sku,
    poi.quantity AS ordered_quantity
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = po.id
JOIN public.products AS p
    ON p.id = poi.product_id
WHERE s.contact_email = 'contact@cedar-it.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-28 10:00:00+00'
  AND p.sku = 'IT-MONITOR-001'
FOR UPDATE OF poi;

SELECT
    po.id AS purchase_order_id,
    p.sku,
    poi.quantity AS ordered_quantity,
    COALESCE(
        SUM(
            CASE
                WHEN gr.id IS NOT NULL
                THEN gri.quantity_accepted + gri.quantity_rejected
                ELSE 0
            END
        ),
        0
    ) AS previously_received_quantity,
    poi.quantity - COALESCE(
        SUM(
            CASE
                WHEN gr.id IS NOT NULL
                THEN gri.quantity_accepted + gri.quantity_rejected
                ELSE 0
            END
        ),
        0
    ) AS remaining_quantity
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = po.id
JOIN public.products AS p
    ON p.id = poi.product_id
LEFT JOIN public.goods_receipt_items AS gri
    ON gri.purchase_order_id = po.id
   AND gri.product_id = p.id
LEFT JOIN public.goods_receipts AS gr
    ON gr.id = gri.goods_receipt_id
   AND gr.status <> 'cancelled'
WHERE s.contact_email = 'contact@cedar-it.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-28 10:00:00+00'
  AND p.sku = 'IT-MONITOR-001'
GROUP BY po.id, p.sku, poi.quantity;

-- Record the request key inside the same transaction as the business writes.
INSERT INTO public.idempotency_records (
    operation,
    idempotency_key,
    request_hash,
    status,
    expires_at
)
VALUES (
    'goods_receipts.create',
    'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401',
    md5('TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401') || md5('TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401:body'),
    'processing',
    CURRENT_TIMESTAMP + INTERVAL '7 days'
)
ON CONFLICT (operation, idempotency_key) DO NOTHING;

INSERT INTO public.goods_receipts (
    purchase_order_id,
    received_by,
    supplier_delivery_reference,
    status,
    received_at,
    notes
)
SELECT
    po.id,
    receiver.id,
    'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401',
    'draft',
    CURRENT_TIMESTAMP,
    'TRANSACTION-PRACTICE COMMIT exercise: monitor partial delivery.'
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.users AS receiver
    ON receiver.email = 'reporting-fixture.approver@example.invalid'
WHERE s.contact_email = 'contact@cedar-it.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-28 10:00:00+00'
  AND NOT EXISTS (
      SELECT 1
      FROM public.goods_receipts AS existing
      WHERE existing.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
  );

INSERT INTO public.goods_receipt_items (
    goods_receipt_id,
    purchase_order_id,
    product_id,
    quantity_accepted,
    quantity_rejected,
    notes
)
SELECT
    gr.id,
    gr.purchase_order_id,
    p.id,
    2,
    1,
    'Two accepted monitors; one rejected monitor.'
FROM public.goods_receipts AS gr
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = gr.purchase_order_id
JOIN public.products AS p
    ON p.id = poi.product_id
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
  AND p.sku = 'IT-MONITOR-001'
  AND NOT EXISTS (
      SELECT 1
      FROM public.goods_receipt_items AS existing
      WHERE existing.goods_receipt_id = gr.id
        AND existing.product_id = p.id
  )
  AND 3 <= poi.quantity - COALESCE((
      SELECT SUM(previous.quantity_accepted + previous.quantity_rejected)
      FROM public.goods_receipt_items AS previous
      JOIN public.goods_receipts AS previous_receipt
          ON previous_receipt.id = previous.goods_receipt_id
      WHERE previous.purchase_order_id = poi.purchase_order_id
        AND previous.product_id = poi.product_id
        AND previous_receipt.status <> 'cancelled'
  ), 0);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.goods_receipts AS gr
        JOIN public.goods_receipt_items AS gri
            ON gri.goods_receipt_id = gr.id
        JOIN public.products AS p
            ON p.id = gri.product_id
        WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
          AND p.sku = 'IT-MONITOR-001'
          AND gri.quantity_accepted = 2
          AND gri.quantity_rejected = 1
    ) THEN
        RAISE EXCEPTION
            'Receipt line was not created. Check the target order and its remaining quantity; transaction must not be committed.';
    END IF;
END;
$$;

-- Add one ledger movement for the accepted quantity only. The movement's
-- UNIQUE(goods_receipt_item_id) constraint is a second layer against replay.
WITH new_movement AS (
    INSERT INTO public.inventory_movements (
        product_id,
        movement_type,
        quantity_delta,
        goods_receipt_item_id,
        performed_by,
        reference_note
    )
    SELECT
        gri.product_id,
        'receipt',
        gri.quantity_accepted,
        gri.id,
        receiver.id,
        'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
    FROM public.goods_receipts AS gr
    JOIN public.goods_receipt_items AS gri
        ON gri.goods_receipt_id = gr.id
    JOIN public.products AS p
        ON p.id = gri.product_id
    JOIN public.users AS receiver
        ON receiver.email = 'reporting-fixture.approver@example.invalid'
    WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
      AND p.sku = 'IT-MONITOR-001'
      AND gr.status = 'draft'
      AND gri.quantity_accepted > 0
    ON CONFLICT (goods_receipt_item_id) DO NOTHING
    RETURNING product_id, quantity_delta
)
INSERT INTO public.inventory_balances AS balance (
    product_id,
    quantity_on_hand,
    updated_at
)
SELECT
    product_id,
    SUM(quantity_delta),
    CURRENT_TIMESTAMP
FROM new_movement
GROUP BY product_id
ON CONFLICT (product_id) DO UPDATE
SET
    quantity_on_hand = balance.quantity_on_hand + EXCLUDED.quantity_on_hand,
    updated_at = CURRENT_TIMESTAMP;

-- Post the receipt only after the matching inventory movement was inserted.
UPDATE public.goods_receipts AS gr
SET
    status = 'posted',
    posted_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
  AND gr.status = 'draft'
  AND EXISTS (
      SELECT 1
      FROM public.inventory_movements AS im
      JOIN public.goods_receipt_items AS gri
          ON gri.id = im.goods_receipt_item_id
      JOIN public.products AS p
          ON p.id = gri.product_id
      WHERE gri.goods_receipt_id = gr.id
        AND p.sku = 'IT-MONITOR-001'
        AND im.movement_type = 'receipt'
        AND im.quantity_delta = gri.quantity_accepted
  );

-- Derive the order status from posted receipt quantities for every order line.
WITH line_progress AS (
    SELECT
        poi.product_id,
        poi.quantity,
        COALESCE(
            SUM(
                CASE
                    WHEN gr.status = 'posted'
                    THEN gri.quantity_accepted + gri.quantity_rejected
                    ELSE 0
                END
            ),
            0
        ) AS received_quantity
    FROM public.purchase_order_items AS poi
    LEFT JOIN public.goods_receipt_items AS gri
        ON gri.purchase_order_id = poi.purchase_order_id
       AND gri.product_id = poi.product_id
    LEFT JOIN public.goods_receipts AS gr
        ON gr.id = gri.goods_receipt_id
       AND gr.status = 'posted'
    WHERE poi.purchase_order_id = (
        SELECT po.id
        FROM public.purchase_orders AS po
        JOIN public.suppliers AS s
            ON s.id = po.supplier_id
        WHERE s.contact_email = 'contact@cedar-it.example'
          AND po.created_at = TIMESTAMPTZ '2026-01-28 10:00:00+00'
    )
    GROUP BY poi.product_id, poi.quantity
), order_progress AS (
    SELECT BOOL_AND(received_quantity >= quantity) AS fully_received
    FROM line_progress
)
UPDATE public.purchase_orders AS po
SET
    status = CASE
        WHEN order_progress.fully_received THEN 'received'
        ELSE 'partially_received'
    END,
    updated_at = CURRENT_TIMESTAMP
FROM order_progress
JOIN public.suppliers AS s
    ON s.contact_email = 'contact@cedar-it.example'
WHERE po.supplier_id = s.id
  AND po.created_at = TIMESTAMPTZ '2026-01-28 10:00:00+00'
  AND EXISTS (
      SELECT 1
      FROM public.goods_receipts AS gr
      WHERE gr.purchase_order_id = po.id
        AND gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
        AND gr.status = 'posted'
  );

-- Complete the request record in the same transaction as the receipt.
UPDATE public.idempotency_records
SET
    status = 'completed',
    response_status_code = 201,
    response_body = jsonb_build_object(
        'supplierDeliveryReference', 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401',
        'acceptedQuantity', 2,
        'rejectedQuantity', 1
    ),
    completed_at = CURRENT_TIMESTAMP
WHERE operation = 'goods_receipts.create'
  AND idempotency_key = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
  AND status = 'processing';

-- Inspect the complete unit of work before committing.
SELECT
    gr.supplier_delivery_reference,
    gr.status AS receipt_status,
    gr.posted_at,
    p.sku,
    gri.quantity_accepted,
    gri.quantity_rejected,
    im.quantity_delta,
    ib.quantity_on_hand,
    po.status AS purchase_order_status,
    ir.status AS idempotency_status
FROM public.goods_receipts AS gr
JOIN public.goods_receipt_items AS gri
    ON gri.goods_receipt_id = gr.id
JOIN public.products AS p
    ON p.id = gri.product_id
LEFT JOIN public.inventory_movements AS im
    ON im.goods_receipt_item_id = gri.id
LEFT JOIN public.inventory_balances AS ib
    ON ib.product_id = p.id
JOIN public.purchase_orders AS po
    ON po.id = gr.purchase_order_id
LEFT JOIN public.idempotency_records AS ir
    ON ir.operation = 'goods_receipts.create'
   AND ir.idempotency_key = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401'
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-COMMIT-CEDAR-20260401';

COMMIT;

-- Expected committed result: posted receipt, accepted=2, rejected=1,
-- receipt movement=+2, monitor balance increased by 2, and order status is
-- partially_received (5 ordered, 3 accounted for). Re-running this block does
-- not add a second movement or increment the balance a second time.


-- ============================================================================
-- 4. GOODS RECEIPT + INVENTORY TRANSACTION — ROLLBACK
-- ============================================================================
-- Demonstrates that a receipt header, receipt line, inventory movement,
-- balance upsert, order status update, and idempotency record all disappear
-- together when a transaction is rolled back.
--
-- The Atlas order dated 2026-01-20 contains 10 A4 paper packs. This example
-- temporarily receives 3 accepted packs and then rolls the whole operation back.

-- Capture the balance before the transaction for comparison after rollback.
SELECT
    p.sku,
    COALESCE(ib.quantity_on_hand, 0) AS balance_before_rollback_test,
    COALESCE(ledger.ledger_quantity, 0) AS ledger_before_rollback_test
FROM public.products AS p
LEFT JOIN public.inventory_balances AS ib
    ON ib.product_id = p.id
LEFT JOIN LATERAL (
    SELECT SUM(im.quantity_delta) AS ledger_quantity
    FROM public.inventory_movements AS im
    WHERE im.product_id = p.id
) AS ledger ON TRUE
WHERE p.sku = 'OFF-PAPER-A4-001';

BEGIN;

SELECT
    po.id AS purchase_order_id,
    poi.id AS purchase_order_item_id,
    p.sku,
    poi.quantity AS ordered_quantity
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = po.id
JOIN public.products AS p
    ON p.id = poi.product_id
WHERE s.contact_email = 'sales@atlas-office.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00'
  AND p.sku = 'OFF-PAPER-A4-001'
FOR UPDATE OF poi;

SELECT
    po.id AS purchase_order_id,
    p.sku,
    poi.quantity AS ordered_quantity,
    COALESCE(
        SUM(
            CASE
                WHEN gr.id IS NOT NULL
                THEN gri.quantity_accepted + gri.quantity_rejected
                ELSE 0
            END
        ),
        0
    ) AS previously_received_quantity,
    poi.quantity - COALESCE(
        SUM(
            CASE
                WHEN gr.id IS NOT NULL
                THEN gri.quantity_accepted + gri.quantity_rejected
                ELSE 0
            END
        ),
        0
    ) AS remaining_quantity
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = po.id
JOIN public.products AS p
    ON p.id = poi.product_id
LEFT JOIN public.goods_receipt_items AS gri
    ON gri.purchase_order_id = po.id
   AND gri.product_id = p.id
LEFT JOIN public.goods_receipts AS gr
    ON gr.id = gri.goods_receipt_id
   AND gr.status <> 'cancelled'
WHERE s.contact_email = 'sales@atlas-office.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00'
  AND p.sku = 'OFF-PAPER-A4-001'
GROUP BY po.id, p.sku, poi.quantity;

INSERT INTO public.idempotency_records (
    operation,
    idempotency_key,
    request_hash,
    status,
    expires_at
)
VALUES (
    'goods_receipts.create',
    'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401',
    md5('TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401') || md5('TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401:body'),
    'processing',
    CURRENT_TIMESTAMP + INTERVAL '7 days'
)
ON CONFLICT (operation, idempotency_key) DO NOTHING;

INSERT INTO public.goods_receipts (
    purchase_order_id,
    received_by,
    supplier_delivery_reference,
    status,
    received_at,
    notes
)
SELECT
    po.id,
    receiver.id,
    'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401',
    'draft',
    CURRENT_TIMESTAMP,
    'TRANSACTION-PRACTICE ROLLBACK exercise: this receipt must not persist.'
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
JOIN public.users AS receiver
    ON receiver.email = 'reporting-fixture.approver@example.invalid'
WHERE s.contact_email = 'sales@atlas-office.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00'
  AND NOT EXISTS (
      SELECT 1
      FROM public.goods_receipts AS existing
      WHERE existing.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
  );

INSERT INTO public.goods_receipt_items (
    goods_receipt_id,
    purchase_order_id,
    product_id,
    quantity_accepted,
    quantity_rejected,
    notes
)
SELECT
    gr.id,
    gr.purchase_order_id,
    p.id,
    3,
    0,
    'Three accepted A4 paper packs; transaction will be rolled back.'
FROM public.goods_receipts AS gr
JOIN public.purchase_order_items AS poi
    ON poi.purchase_order_id = gr.purchase_order_id
JOIN public.products AS p
    ON p.id = poi.product_id
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
  AND p.sku = 'OFF-PAPER-A4-001'
  AND NOT EXISTS (
      SELECT 1
      FROM public.goods_receipt_items AS existing
      WHERE existing.goods_receipt_id = gr.id
        AND existing.product_id = p.id
  )
  AND 3 <= poi.quantity - COALESCE((
      SELECT SUM(previous.quantity_accepted + previous.quantity_rejected)
      FROM public.goods_receipt_items AS previous
      JOIN public.goods_receipts AS previous_receipt
          ON previous_receipt.id = previous.goods_receipt_id
      WHERE previous.purchase_order_id = poi.purchase_order_id
        AND previous.product_id = poi.product_id
        AND previous_receipt.status <> 'cancelled'
  ), 0);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.goods_receipts AS gr
        JOIN public.goods_receipt_items AS gri
            ON gri.goods_receipt_id = gr.id
        JOIN public.products AS p
            ON p.id = gri.product_id
        WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
          AND p.sku = 'OFF-PAPER-A4-001'
          AND gri.quantity_accepted = 3
          AND gri.quantity_rejected = 0
    ) THEN
        RAISE EXCEPTION
            'Rollback demonstration receipt line was not created. Check the target order and its remaining quantity.';
    END IF;
END;
$$;

WITH new_movement AS (
    INSERT INTO public.inventory_movements (
        product_id,
        movement_type,
        quantity_delta,
        goods_receipt_item_id,
        performed_by,
        reference_note
    )
    SELECT
        gri.product_id,
        'receipt',
        gri.quantity_accepted,
        gri.id,
        receiver.id,
        'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
    FROM public.goods_receipts AS gr
    JOIN public.goods_receipt_items AS gri
        ON gri.goods_receipt_id = gr.id
    JOIN public.products AS p
        ON p.id = gri.product_id
    JOIN public.users AS receiver
        ON receiver.email = 'reporting-fixture.approver@example.invalid'
    WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
      AND p.sku = 'OFF-PAPER-A4-001'
      AND gr.status = 'draft'
      AND gri.quantity_accepted > 0
    ON CONFLICT (goods_receipt_item_id) DO NOTHING
    RETURNING product_id, quantity_delta
)
INSERT INTO public.inventory_balances AS balance (
    product_id,
    quantity_on_hand,
    updated_at
)
SELECT
    product_id,
    SUM(quantity_delta),
    CURRENT_TIMESTAMP
FROM new_movement
GROUP BY product_id
ON CONFLICT (product_id) DO UPDATE
SET
    quantity_on_hand = balance.quantity_on_hand + EXCLUDED.quantity_on_hand,
    updated_at = CURRENT_TIMESTAMP;

UPDATE public.goods_receipts AS gr
SET
    status = 'posted',
    posted_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
  AND gr.status = 'draft'
  AND EXISTS (
      SELECT 1
      FROM public.inventory_movements AS im
      JOIN public.goods_receipt_items AS gri
          ON gri.id = im.goods_receipt_item_id
      JOIN public.products AS p
          ON p.id = gri.product_id
      WHERE gri.goods_receipt_id = gr.id
        AND p.sku = 'OFF-PAPER-A4-001'
        AND im.movement_type = 'receipt'
        AND im.quantity_delta = gri.quantity_accepted
  );

WITH line_progress AS (
    SELECT
        poi.product_id,
        poi.quantity,
        COALESCE(
            SUM(
                CASE
                    WHEN gr.status = 'posted'
                    THEN gri.quantity_accepted + gri.quantity_rejected
                    ELSE 0
                END
            ),
            0
        ) AS received_quantity
    FROM public.purchase_order_items AS poi
    LEFT JOIN public.goods_receipt_items AS gri
        ON gri.purchase_order_id = poi.purchase_order_id
       AND gri.product_id = poi.product_id
    LEFT JOIN public.goods_receipts AS gr
        ON gr.id = gri.goods_receipt_id
       AND gr.status = 'posted'
    WHERE poi.purchase_order_id = (
        SELECT po.id
        FROM public.purchase_orders AS po
        JOIN public.suppliers AS s
            ON s.id = po.supplier_id
        WHERE s.contact_email = 'sales@atlas-office.example'
          AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00'
    )
    GROUP BY poi.product_id, poi.quantity
), order_progress AS (
    SELECT BOOL_AND(received_quantity >= quantity) AS fully_received
    FROM line_progress
)
UPDATE public.purchase_orders AS po
SET
    status = CASE
        WHEN order_progress.fully_received THEN 'received'
        ELSE 'partially_received'
    END,
    updated_at = CURRENT_TIMESTAMP
FROM order_progress
JOIN public.suppliers AS s
    ON s.contact_email = 'sales@atlas-office.example'
WHERE po.supplier_id = s.id
  AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00'
  AND EXISTS (
      SELECT 1
      FROM public.goods_receipts AS gr
      WHERE gr.purchase_order_id = po.id
        AND gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
        AND gr.status = 'posted'
  );

UPDATE public.idempotency_records
SET
    status = 'completed',
    response_status_code = 201,
    response_body = jsonb_build_object(
        'supplierDeliveryReference', 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401',
        'acceptedQuantity', 3,
        'rejectedQuantity', 0
    ),
    completed_at = CURRENT_TIMESTAMP
WHERE operation = 'goods_receipts.create'
  AND idempotency_key = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
  AND status = 'processing';

-- Inspect temporary state: the receipt is posted, movement is +3, the balance
-- is temporarily higher, and the order is temporarily partially_received.
SELECT
    gr.supplier_delivery_reference,
    gr.status AS temporary_receipt_status,
    p.sku,
    gri.quantity_accepted,
    im.quantity_delta AS temporary_movement,
    ib.quantity_on_hand AS temporary_balance,
    po.status AS temporary_order_status,
    ir.status AS temporary_idempotency_status
FROM public.goods_receipts AS gr
JOIN public.goods_receipt_items AS gri
    ON gri.goods_receipt_id = gr.id
JOIN public.products AS p
    ON p.id = gri.product_id
LEFT JOIN public.inventory_movements AS im
    ON im.goods_receipt_item_id = gri.id
LEFT JOIN public.inventory_balances AS ib
    ON ib.product_id = p.id
JOIN public.purchase_orders AS po
    ON po.id = gr.purchase_order_id
LEFT JOIN public.idempotency_records AS ir
    ON ir.operation = 'goods_receipts.create'
   AND ir.idempotency_key = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401';

ROLLBACK;

-- After ROLLBACK, the marker receipt, its line, movement, and idempotency row
-- must all be absent. The balance and order status must match their prior state.
SELECT
    NOT EXISTS (
        SELECT 1
        FROM public.goods_receipts
        WHERE supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
    ) AS receipt_rolled_back,
    NOT EXISTS (
        SELECT 1
        FROM public.idempotency_records
        WHERE operation = 'goods_receipts.create'
          AND idempotency_key = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
    ) AS idempotency_rolled_back,
    NOT EXISTS (
        SELECT 1
        FROM public.inventory_movements AS im
        JOIN public.goods_receipt_items AS gri
            ON gri.id = im.goods_receipt_item_id
        JOIN public.goods_receipts AS gr
            ON gr.id = gri.goods_receipt_id
        WHERE gr.supplier_delivery_reference = 'TRANSACTION-PRACTICE-ROLLBACK-ATLAS-20260401'
    ) AS movement_rolled_back;

SELECT
    p.sku,
    COALESCE(ib.quantity_on_hand, 0) AS balance_after_rollback,
    COALESCE(ledger.ledger_quantity, 0) AS ledger_after_rollback
FROM public.products AS p
LEFT JOIN public.inventory_balances AS ib
    ON ib.product_id = p.id
LEFT JOIN LATERAL (
    SELECT SUM(im.quantity_delta) AS ledger_quantity
    FROM public.inventory_movements AS im
    WHERE im.product_id = p.id
) AS ledger ON TRUE
WHERE p.sku = 'OFF-PAPER-A4-001';

-- The final paper balance/ledger values should equal the values shown before
-- the rollback example. Compare the before/after result sets manually.
SELECT
    po.id AS purchase_order_id,
    po.status AS order_status_after_rollback
FROM public.purchase_orders AS po
JOIN public.suppliers AS s
    ON s.id = po.supplier_id
WHERE s.contact_email = 'sales@atlas-office.example'
  AND po.created_at = TIMESTAMPTZ '2026-01-20 10:00:00+00';
