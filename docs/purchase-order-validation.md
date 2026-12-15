# Purchase-order reference and quantity validation

## Scope

`PurchaseOrdersService.createDraft` creates a draft purchase order for an
existing submitted or approved purchase requisition. It uses the existing
Prisma `PurchaseOrder` and `PurchaseOrderItem` models; no parallel ORM model or
entity layer is introduced. This is a service-level capability. HTTP routes
and controller-level permissions are separate work.

## Required references

- The selected supplier must exist and be active.
- The source requisition must exist and be in `submitted` or `approved` status.
- Every product must exist, be active, and occur on the source requisition.
- The selected supplier must have a supplier-product offer for every line.
- A product can appear only once in a purchase order.
- The request must contain 1–100 line items.

## Quantity and price rules

Every quantity must be a positive whole number that fits PostgreSQL `INTEGER`
(`1` through `2,147,483,647`). The service repeats this validation so direct
service calls cannot bypass the DTO rules. Unit price is not accepted from the
client; each order line copies the price from the selected supplier's existing
offer.

## Transaction behavior

The create operation locks the source requisition, supplier, and product rows
before checking their status or activity. Product locks are acquired in
ascending ID order. Header and line items are created in one Prisma transaction,
so a failed reference check cannot leave a partial purchase order.

The request supplies only `supplierId`, `productId`, and `quantity`. The server
sets the requisition/supplier references on each line and obtains the price
from `SupplierProduct`, preserving the composite foreign-key relationships in
the Prisma schema.
