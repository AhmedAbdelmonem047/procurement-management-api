# Purchase Requisition Draft Workflow

## Scope

The requisition workflow uses the existing Prisma `PurchaseRequisition` and
`PurchaseRequisitionItem` models directly. No additional ORM entity/model layer
is maintained.

`RequisitionsService` exposes the following operations:

| Method                                           | Behavior                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `createDraft(requesterId)`                       | Creates an empty draft for an active requester.                                                              |
| `create(requesterId, dto)`                       | Preserves the one-call requisition creation operation that creates a draft and its initial items atomically. |
| `addItem(requisitionId, requesterId, dto)`       | Adds one active product to an owned draft.                                                                   |
| `removeItem(requisitionId, itemId, requesterId)` | Removes a line from an owned draft.                                                                          |
| `submit(requisitionId, requesterId)`             | Submits an owned draft after checking its lines and products.                                                |
| `cancel(requisitionId, requesterId)`             | Cancels an owned draft or submitted requisition.                                                             |

## Status transitions

| Current status                      | Operation                       | Result      |
| ----------------------------------- | ------------------------------- | ----------- |
| `draft`                             | Submit a non-empty requisition  | `submitted` |
| `draft`                             | Cancel                          | `cancelled` |
| `submitted`                         | Cancel before approval          | `cancelled` |
| `submitted`                         | Add/remove item or submit again | Rejected    |
| `approved`, `rejected`, `cancelled` | Cancel                          | Rejected    |

The database supplies `draft` as the initial status. A draft may temporarily have
zero items while it is being assembled, but submission requires at least one
item. Each requisition is limited to 100 unique product lines. Quantities must
be positive 32-bit integers, and product IDs must fit PostgreSQL `BIGINT`.

Before an item is added or a requisition is submitted, its products are locked
and checked to ensure they still exist and are active. A requester may modify
or transition only their own requisition. Missing and non-owned requisitions
return the same not-found result.

## Transaction and concurrency behavior

Every mutation runs in a Prisma transaction. The parent requisition row is
locked before checking its status or changing its items. This serializes item
add/remove operations with submit/cancel operations for the same requisition.
Product rows are locked in ascending ID order to make product validation
consistent with catalogue archival and avoid inconsistent lock ordering.

The service layer implements the ownership and state invariants. HTTP
controllers and route-level permission decorators are separate work; callers
must derive `requesterId` from the authenticated principal, never from a body
field supplied by the client.
