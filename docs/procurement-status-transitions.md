# Procurement status transitions

The application and PostgreSQL both enforce explicit state transitions for
purchase requisitions and purchase orders. A status is not a freely editable
field: callers must use a business operation that represents an allowed
transition. Create DTOs intentionally do not expose `status`.

## Purchase requisitions

| Current status | Allowed next status                 | Meaning                                                                       |
| -------------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| `draft`        | `submitted`, `cancelled`            | Requester submits or abandons the draft.                                      |
| `submitted`    | `approved`, `rejected`, `cancelled` | An approval decision is recorded, or the requester cancels before a decision. |
| `approved`     | —                                   | Terminal for the requisition workflow.                                        |
| `rejected`     | —                                   | Terminal. A new request must be created rather than reopening it.             |
| `cancelled`    | —                                   | Terminal.                                                                     |

The requester-scoped `submit()` and `cancel()` operations lock the requisition,
validate its current state, and issue a conditional update using that exact
current state. This prevents a stale update from overwriting a concurrent
transition.

## Purchase orders

| Current status       | Allowed next status                 | Meaning                                                      |
| -------------------- | ----------------------------------- | ------------------------------------------------------------ |
| `draft`              | `pending_approval`, `cancelled`     | Submit the draft for approval or abandon it.                 |
| `pending_approval`   | `approved`, `rejected`, `cancelled` | Approval decision or cancellation before approval completes. |
| `approved`           | `issued`, `cancelled`               | Issue the approved order or cancel it before issue.          |
| `issued`             | `partially_received`, `received`    | Record goods received against the issued order.              |
| `partially_received` | `received`                          | Complete receiving.                                          |
| `rejected`           | —                                   | Terminal.                                                    |
| `received`           | —                                   | Terminal/closed: all ordered quantities have been received.  |
| `cancelled`          | —                                   | Terminal.                                                    |

Purchase orders are created in `draft` from approved requisitions. An
authorized buyer or admin submits a draft to `pending_approval`; an authorized
approver or admin then approves or rejects it. Approval/rejection updates the
order and appends an `Approval` record in one transaction. Creation, submission,
approval, rejection, and cancellation each also append an `AuditLog` event in
the same transaction, recording the actor, entity, timestamp, and old/new state
where applicable. Every implemented transition uses the shared assertion in
`src/modules/procurement/status-transitions.ts` and a locked, conditional update.

## Enforcement layers

1. **DTO layer:** the global `ValidationPipe` rejects non-whitelisted `status`
   fields. Requisition and purchase-order create DTOs do not define a status
   property.
2. **Service layer:** the shared transition assertions reject invalid edges
   with HTTP `409 Conflict`. Existing requisition submit/cancel operations use
   these assertions and condition their updates on the exact state read under
   lock.
3. **Database layer:** migration
   `20261215_enforce_status_transitions` installs triggers on
   `purchase_requisitions` and `purchase_orders`. New records must start in
   `draft`, and later changes must follow the transition matrix. Direct Prisma,
   SQL, or other application updates cannot start in an advanced state or skip
   an edge. The existing CHECK constraints continue to enforce the allowed
   status vocabulary.

A same-state update is treated as a no-op by the triggers; any changed status
must follow the transition matrix. Approval and goods-receipt event statuses
are not lifecycle state machines. Purchase-order item rows are separately
protected by the `20261216_immutable_purchase_order_items` trigger: updates and
deletes are rejected so the line quantity and price snapshot cannot be
rewritten.
