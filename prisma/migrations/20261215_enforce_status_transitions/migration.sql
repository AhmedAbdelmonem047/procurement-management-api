-- Enforce lifecycle transitions inside PostgreSQL as well as in the service
-- layer. This prevents callers that bypass DTOs/services from skipping states.

CREATE OR REPLACE FUNCTION enforce_purchase_requisition_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION
        'A purchase requisition must be created in draft status (received: %)',
        NEW.status
        USING
          ERRCODE = '23514',
          CONSTRAINT = 'chk_purchase_requisitions_initial_status';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('submitted', 'cancelled'))
    OR
    (OLD.status = 'submitted' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
  ) THEN
    RAISE EXCEPTION
      'Invalid purchase requisition status transition: % -> %',
      OLD.status,
      NEW.status
      USING
        ERRCODE = '23514',
        CONSTRAINT = 'chk_purchase_requisitions_status_transition';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_purchase_requisitions_status_transition
BEFORE INSERT OR UPDATE OF status ON purchase_requisitions
FOR EACH ROW
EXECUTE FUNCTION enforce_purchase_requisition_status_transition();

CREATE OR REPLACE FUNCTION enforce_purchase_order_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION
        'A purchase order must be created in draft status (received: %)',
        NEW.status
        USING
          ERRCODE = '23514',
          CONSTRAINT = 'chk_purchase_orders_initial_status';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('pending_approval', 'cancelled'))
    OR
    (OLD.status = 'pending_approval' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
    OR
    (OLD.status = 'approved' AND NEW.status IN ('issued', 'cancelled'))
    OR
    (OLD.status = 'issued' AND NEW.status IN ('partially_received', 'received'))
    OR
    (OLD.status = 'partially_received' AND NEW.status = 'received')
  ) THEN
    RAISE EXCEPTION
      'Invalid purchase order status transition: % -> %',
      OLD.status,
      NEW.status
      USING
        ERRCODE = '23514',
        CONSTRAINT = 'chk_purchase_orders_status_transition';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_purchase_orders_status_transition
BEFORE INSERT OR UPDATE OF status ON purchase_orders
FOR EACH ROW
EXECUTE FUNCTION enforce_purchase_order_status_transition();
