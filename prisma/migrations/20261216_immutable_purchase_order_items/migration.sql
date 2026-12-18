-- Purchase-order lines are historical commitments. They are created only
-- while the parent order is a draft and cannot be updated or deleted later.
-- Correct an order by cancelling it (where allowed) and creating a replacement.

CREATE OR REPLACE FUNCTION enforce_purchase_order_item_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status VARCHAR(24);
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status
    INTO parent_status
    FROM purchase_orders
    WHERE id = NEW.purchase_order_id;

    IF parent_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION
        'Purchase order items can only be added while the order is a draft'
        USING
          ERRCODE = '23514',
          CONSTRAINT = 'chk_purchase_order_items_draft_insert';
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'Purchase order items are immutable; cancel the purchase order and create a replacement'
    USING
      ERRCODE = '23514',
      CONSTRAINT = 'chk_purchase_order_items_immutable';
END;
$$;

CREATE TRIGGER trg_purchase_order_items_immutable
BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_items
FOR EACH ROW
EXECUTE FUNCTION enforce_purchase_order_item_immutability();

-- Approval records are append-only audit events. Never rewrite the recorded
-- approver, outcome, or decision timestamp.
CREATE OR REPLACE FUNCTION prevent_purchase_order_approval_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'Purchase order approval decisions are immutable'
    USING
      ERRCODE = '23514',
      CONSTRAINT = 'chk_purchase_order_approvals_immutable';
END;
$$;

CREATE TRIGGER trg_purchase_order_approvals_immutable
BEFORE UPDATE OR DELETE ON purchase_order_approvals
FOR EACH ROW
EXECUTE FUNCTION prevent_purchase_order_approval_mutation();
