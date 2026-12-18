# Purchase Requisition Workflow

## Scope

The requisition workflow uses the existing Prisma `PurchaseRequisition` and
`PurchaseRequisitionItem` models directly. Decision history is recorded in the
shared `AuditLog`; no additional ORM approval entity is maintained.

`RequisitionsService` exposes the following operations:

| Method                                           | Behavior                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `createDraft(requesterId)`                       | Creates an empty draft for an active requester.                      |
| `create(requesterId, dto)`                       | Creates a draft and its initial items atomically.                    |
| `addItem(requisitionId, requesterId, dto)`       | Adds one active product to an owned draft.                           |
| `removeItem(requisitionId, itemId, requesterId)` | Removes a line from an owned draft.                                  |
| `submit(requisitionId, requesterId)`             | Submits an owned draft after checking its lines and products.        |
| `approve(requisitionId, approverId)`             | Approves a submitted requisition and audits the decision atomically. |
| `reject(requisitionId, approverId)`              | Rejects a submitted requisition and audits the decision atomically.  |
| `cancel(requisitionId, requesterId)`             | Cancels an owned draft or submitted requisition.                     |

## HTTP decision endpoints

| Method | URL                                             | Permission             | Result                                 |
| ------ | ----------------------------------------------- | ---------------------- | -------------------------------------- |
| `POST` | `/purchase-requisitions/:requisitionId/approve` | `requisitions.approve` | `200 OK` with the approved requisition |
| `POST` | `/purchase-requisitions/:requisitionId/reject`  | `requisitions.approve` | `200 OK` with the rejected requisition |

The actor is always taken from `@CurrentUser()`; the client cannot provide an
approver ID or a status in the request body. The `approver` and `admin` roles
receive `requisitions.approve`. Buyers can prepare and submit requisitions but
cannot decide them. Warehouse users cannot decide requisitions.

A requester cannot approve or reject their own requisition, including when
they have multiple roles. The service also verifies that the decision actor
exists and is active.

## Status transitions

| Current status                      | Operation                         | Result      |
| ----------------------------------- | --------------------------------- | ----------- |
| `draft`                             | Submit a non-empty requisition    | `submitted` |
| `draft`                             | Requester cancels                 | `cancelled` |
| `submitted`                         | Approver approves                 | `approved`  |
| `submitted`                         | Approver rejects                  | `rejected`  |
| `submitted`                         | Requester cancels before decision | `cancelled` |
| `submitted`                         | Add/remove item or submit again   | Rejected    |
| `approved`, `rejected`, `cancelled` | Decide or cancel again            | Rejected    |

The database supplies `draft` as the initial status. A draft may temporarily
have zero items while it is being assembled, but submission requires at least
one item. Each requisition is limited to 100 unique product lines. Quantities
must be positive 32-bit integers, and product IDs must fit PostgreSQL
`BIGINT`.

Before an item is added or a requisition is submitted, its products are locked
and checked to ensure they still exist and are active. A requester may modify
or transition only their own requisition. Missing and non-owned requisitions
return the same not-found result.

## Transaction and concurrency behavior

Every mutation runs in a Prisma transaction. The parent requisition row is
locked before checking its status or changing its items. This serializes item
add/remove operations with submit/cancel operations for the same requisition.
Approval and rejection acquire the same parent-row lock, so competing decisions
are serialized: only the first valid decision can update `submitted`; a later
decision receives a conflict response.

The conditional status update and audit insertion happen in one transaction.
Successful decisions append one `AuditLog` event with action
`purchase_requisition.approved` or `purchase_requisition.rejected`,
`entityType = purchase_requisition`, the requisition ID, old/new statuses, the
authenticated actor ID, and requester ID metadata. An audit failure rolls back
the status update. The service loads the full requisition response after the
transaction commits.

Product rows are locked in ascending ID order to make product validation
consistent with catalogue archival and avoid inconsistent lock ordering. The
service layer implements ownership, active-actor, segregation-of-duties, and
state invariants; controllers enforce the route-level RBAC permission.

## Tests

Run `npm run test:requisition-approval` for service decision rules and HTTP
authorization tests. Run `npm run test:procurement` for the complete requisition,
approval, purchase-order, and status-transition regression suites. Run
`npm run test:integration` for real PostgreSQL tests covering approval/rejection,
audit persistence, concurrent decisions, purchase-order creation, and the
subsequent goods-receipt workflow.
