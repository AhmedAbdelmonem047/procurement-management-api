# Purchase Requisition Workflow

## Scope

The requisition workflow uses the Prisma `PurchaseRequisition` and
`PurchaseRequisitionItem` models directly. Lifecycle history is stored in the
shared `AuditLog`; no separate requisition-approval entity is maintained.

`RequisitionsService` provides empty-draft creation, create-with-lines,
add/update/remove line, paginated listing, owner-scoped detail reads, submission,
cancellation, approval, and rejection. The requester ID is always derived
from the authenticated principal in the controller, never from the JSON body.

## HTTP endpoints

| Method   | URL                                                   | Permission             | Behavior                                                 |
| -------- | ----------------------------------------------------- | ---------------------- | -------------------------------------------------------- |
| `GET`    | `/purchase-requisitions`                              | read-own or read-all   | Paginated list; owner-scoped unless read-all is granted. |
| `GET`    | `/purchase-requisitions/:requisitionId`               | read-own or read-all   | Detail; a non-owner receives `404` when read-own only.   |
| `POST`   | `/purchase-requisitions`                              | `requisitions.create`  | Create a draft with 1–100 initial unique product lines.  |
| `POST`   | `/purchase-requisitions/drafts`                       | `requisitions.create`  | Create an empty draft for incremental line editing.      |
| `POST`   | `/purchase-requisitions/:requisitionId/items`         | `requisitions.create`  | Add one active product line to an owned draft.           |
| `PATCH`  | `/purchase-requisitions/:requisitionId/items/:itemId` | `requisitions.create`  | Update the quantity of one line on an owned draft.       |
| `DELETE` | `/purchase-requisitions/:requisitionId/items/:itemId` | `requisitions.create`  | Remove one line from an owned draft.                     |
| `POST`   | `/purchase-requisitions/:requisitionId/submit`        | `requisitions.submit`  | Submit an owned non-empty draft.                         |
| `POST`   | `/purchase-requisitions/:requisitionId/cancel`        | `requisitions.cancel`  | Cancel an owned draft or submitted requisition.          |
| `POST`   | `/purchase-requisitions/:requisitionId/approve`       | `requisitions.approve` | Approve a submitted requisition.                         |
| `POST`   | `/purchase-requisitions/:requisitionId/reject`        | `requisitions.approve` | Reject a submitted requisition.                          |

The list endpoint accepts `page`, `pageSize`, `sortBy`, `sortOrder`, and
`status`. Valid statuses are `draft`, `submitted`, `approved`, `rejected`, and
`cancelled`. The default order is `createdAt desc`; ID is used as a stable
secondary sort. The response has `data` and `meta` pagination properties.

`buyer` and `admin` can create, submit, and cancel. Buyers receive
`requisitions.read.own`, so their list/detail reads are constrained to records
whose `requesterId` matches the authenticated principal. `approver` and
`admin` receive `requisitions.read.all`; they can inspect all requisitions,
but approvers do not receive requester mutation permissions. Warehouse users
cannot read or mutate requisitions. The read guard authorizes either read
permission, while the controller passes an owner filter for principals without
read-all.

Copy-ready requests for a buyer and approver are available in
[`docs/api-examples/purchase-requisitions.http`](api-examples/purchase-requisitions.http).
Replace the token and sample IDs with values from the local environment; the
file contains placeholders only and no credentials.

## Payload and domain validation

The create-with-lines body is shaped like this:

```json
{
  "items": [
    { "productId": "12", "quantity": 25 },
    { "productId": "18", "quantity": 4 }
  ]
}
```

A draft may temporarily contain zero items while being assembled, but submit
requires at least one line. Each requisition is limited to 100 unique product
lines. Quantities must be positive 32-bit integers, and product IDs must fit
PostgreSQL `BIGINT`. The server rejects caller-supplied requester IDs, status,
price, and total fields. Before an item is added or a requisition is submitted,
its products are locked and checked to ensure they still exist and are active.

A requester may modify or transition only their own requisition. Missing and
non-owned requisitions return the same not-found result. Approved, rejected,
and cancelled requisitions are terminal.

## Status transitions

| Current status                      | Operation                              | Result      |
| ----------------------------------- | -------------------------------------- | ----------- |
| `draft`                             | Submit a non-empty requisition         | `submitted` |
| `draft`                             | Requester cancels                      | `cancelled` |
| `submitted`                         | Approver approves                      | `approved`  |
| `submitted`                         | Approver rejects                       | `rejected`  |
| `submitted`                         | Requester cancels before decision      | `cancelled` |
| `submitted`                         | Add/update/remove item or submit again | Rejected    |
| `approved`, `rejected`, `cancelled` | Decide or cancel again                 | Rejected    |

## Transactions, audit, and concurrency

Every mutation runs in a Prisma transaction. The parent requisition row is
locked before checking its status or changing its items. This serializes item
add/update/remove operations with submit/cancel operations for the same requisition.
Approval and rejection acquire the same parent-row lock, so competing
approval/rejection requests are serialized: only the first valid decision can
update `submitted`; a later decision receives a conflict response.

Submission, cancellation, approval, and rejection append an `AuditLog` event
inside the same transaction as the state transition. Actions are
`purchase_requisition.submitted`, `.cancelled`, `.approved`, and `.rejected`.
Events record the entity type and ID, previous/new status, authenticated actor,
and relevant item-count/requester metadata. If the audit write fails, the
status transition rolls back. Approval/rejection load the full response after
the transaction commits.

Product rows are locked in ascending ID order to make product validation
consistent with catalogue archival and avoid inconsistent lock ordering. The
service layer implements ownership, active-actor, segregation-of-duties, and
state invariants; controllers enforce route-level RBAC permissions.

## Tests

Run `npm run test:requisitions` for requester service and HTTP tests together
with the approval HTTP tests. Run `npm run test:procurement` for requisitions,
purchase orders, and status-transition regression suites. Run
`npm run test:integration` (or `npm run test:e2e`) for real PostgreSQL tests
covering requester-side HTTP creation/edit/read/submit/cancel, approval and
rejection, audit persistence, concurrent decisions, purchase-order creation,
and the subsequent goods-receipt/inventory workflow.
