# Purchase-order workflow and authorization

## Operational roles

The application seeds four canonical roles. Role names are stored lowercase in
PostgreSQL; the labels below are the human-facing names.

| Role                      | Responsibilities                                                           | Allowed purchase-order actions                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ADMIN` (`admin`)         | Full system administration.                                                | Create, submit, approve, reject, cancel, and read. Self-approval is still prohibited.                                          |
| `BUYER` (`buyer`)         | Maintains procurement supplier/catalogue data and manages purchase orders. | Create, submit, cancel, and read. Cannot approve or reject.                                                                    |
| `APPROVER` (`approver`)   | Independently reviews requisitions and purchase orders.                    | Read and decide requisitions and purchase orders. Cannot create, submit, or cancel purchase orders.                            |
| `WAREHOUSE` (`warehouse`) | Handles receiving and stock visibility.                                    | Read purchase orders. Goods receipt and inventory permissions are separate. Cannot create, manage, or approve purchase orders. |

Permission grants are defined once in
`src/common/authorization/authorization.constants.ts` and consumed by the
Prisma seed. `admin` receives every permission. `buyer` receives supplier and
catalogue management, requisition create/read/submit, and purchase-order
read/manage grants, but not either approval permission. `approver` receives
`requisitions.read.all`, `requisitions.approve`, purchase-order-read, and
`purchase_orders.approve`; it cannot manage supplier/catalogue data or the
purchase-order lifecycle. `warehouse` receives purchase-order-read,
goods-receipt read/create/post, and inventory-read permissions.

Apply the new creator-column migration to an existing local database with
`npm run db:deploy`, then run `npm run db:seed` to apply the role matrix. The
seed moves legacy
`requester`, `procurement_manager`, and `catalog_manager` user assignments to
`buyer`, and `receiver` assignments to `warehouse`. It merges duplicate
assignments and removes the obsolete role rows. It does not create users or
automatically assign the `admin` role.

## Purchase-order lifecycle

| Current state                       | Allowed next state                 | Actor / operation                                 |
| ----------------------------------- | ---------------------------------- | ------------------------------------------------- |
| `draft`                             | `pending_approval`                 | Buyer submits for approval.                       |
| `draft`                             | `cancelled`                        | Buyer or admin cancels before submission.         |
| `pending_approval`                  | `approved`                         | Approver or admin approves.                       |
| `pending_approval`                  | `rejected`                         | Approver or admin rejects.                        |
| `pending_approval`                  | `cancelled`                        | Buyer or admin cancels while awaiting a decision. |
| `approved`                          | `issued`                           | Reserved for the issuing workflow.                |
| `approved`                          | `cancelled`                        | Buyer or admin cancels before issue.              |
| `issued`                            | `partially_received` or `received` | Reserved for goods receiving.                     |
| `partially_received`                | `received`                         | Reserved for completion of receiving.             |
| `rejected`, `received`, `cancelled` | —                                  | Terminal states.                                  |

The current status vocabulary does not contain a separate `closed` value.
`received` is the completed/closed terminal state. An approval attempt against a
cancelled, rejected, received/closed, draft, approved, issued, partially
received, or unknown state is rejected with HTTP `409 Conflict`. The service
uses the shared transition matrix and a row lock; the PostgreSQL trigger
independently prevents state skipping for writes that bypass the service.

### Segregation of duties

Every purchase order created through the API stores the authenticated buyer
or admin in `purchase_orders.created_by_id`. The API never accepts a creator ID
from the request body. When approval is attempted, the service locks and
reloads the order. If the authenticated approver ID matches `created_by_id`,
the operation returns HTTP `403 Forbidden` before updating the order, inserting
an Approval, or writing an audit event. This approval separation applies to
every role, including admin; a privileged role does not bypass it. A creator
may still reject an order they created; the
segregation rule specifically prohibits self-approval.

The creator field is nullable only to preserve existing historical orders:
the creator of an order created before this field was introduced cannot be
reconstructed reliably. All newly created orders must supply an active actor
through the service/controller path.

## Audit trail

The following events are written to `audit_logs` in the same database
transaction as the corresponding create or state change:

| Action                                  | Entity type      | Actor                     | Old values         | New values                                            |
| --------------------------------------- | ---------------- | ------------------------- | ------------------ | ----------------------------------------------------- |
| `purchase_order.created`                | `purchase_order` | Authenticated buyer/admin | —                  | Draft status, requisition ID, supplier ID, creator ID |
| `purchase_order.submitted_for_approval` | `purchase_order` | Authenticated buyer/admin | Previous status    | `pending_approval`                                    |
| `purchase_order.approved`               | `purchase_order` | Authenticated approver    | `pending_approval` | `approved`                                            |
| `purchase_order.rejected`               | `purchase_order` | Authenticated approver    | `pending_approval` | `rejected`                                            |
| `purchase_order.cancelled`              | `purchase_order` | Authenticated buyer/admin | Previous status    | `cancelled`                                           |

Each event also stores `actor_id`, `entity_type`, `entity_id`, and the
PostgreSQL-generated `created_at` timestamp. `old_values` and `new_values`
make the transition explicit. Because the audit insert shares the transaction,
a failed audit write rolls back the associated state change.

Approval/rejection additionally append an immutable row to
`purchase_order_approvals`, recording `approver_id`, the decision, and the
database-generated `decided_at`. The two records serve complementary
purposes: `Approval` is the domain decision history, while `AuditLog` is the
cross-entity audit trail.

## API and verification

| Operation                        | Method and route                                             | Required permission       |
| -------------------------------- | ------------------------------------------------------------ | ------------------------- |
| Create from approved requisition | `POST /purchase-requisitions/:requisitionId/purchase-orders` | `purchase_orders.manage`  |
| Submit for approval              | `POST /purchase-orders/:purchaseOrderId/submit-for-approval` | `purchase_orders.manage`  |
| Approve                          | `POST /purchase-orders/:purchaseOrderId/approve`             | `purchase_orders.approve` |
| Reject                           | `POST /purchase-orders/:purchaseOrderId/reject`              | `purchase_orders.approve` |
| Cancel                           | `POST /purchase-orders/:purchaseOrderId/cancel`              | `purchase_orders.manage`  |

Run `npm run test:auth` for the authorization role matrix and guard tests.
Run `npm run test:purchase-orders` for purchase-order service, audit,
segregation-of-duties, state-transition, database-trigger, and cross-role HTTP
negative tests. Run `npm run test:procurement` for purchase-order and
requisition regression coverage.
