# Goods receipt and inventory posting

## Submission endpoint

`POST /purchase-orders/:purchaseOrderId/goods-receipts` creates and posts a
receipt in one operation. The caller must send a Bearer access token with both
`goods_receipts.create` and `goods_receipts.post`, plus a required
`Idempotency-Key` header.

```http
POST /purchase-orders/77/goods-receipts
Authorization: Bearer <access-token>
Idempotency-Key: warehouse-receipt-2026-0041
Content-Type: application/json
```

```json
{
  "supplierDeliveryReference": "DELIVERY-2026-0041",
  "receivedAt": "2026-12-17T10:30:00.000Z",
  "notes": "Delivery received at dock 2",
  "items": [
    {
      "productId": "12",
      "quantityAccepted": 18,
      "quantityRejected": 2,
      "notes": "Two units were damaged"
    }
  ]
}
```

The order must exist and be in `approved`, `issued`, or `partially_received`
state. When a non-zero over-receipt tolerance is configured, a `received` order
can also accept later deliveries up to the remaining cumulative tolerance; its
status remains `received`. Every submitted `productId` must match an item on
that purchase order. The API does not accept a caller-supplied receipt status, receiver ID, inventory
movement, or balance value. The receiver comes from the authenticated user.

The first receipt against an `approved` order performs the existing database-
permitted `approved -> issued -> partially_received/received` transitions in
the same transaction. This preserves the purchase-order lifecycle trigger while
allowing the first receipt to be submitted for an approved order. Later receipts
move an `issued` order to `partially_received`, or a `partially_received` order
to `received` when every ordered line has been accounted for.

## Quantity rules

Each receipt line must have non-negative 32-bit integer `quantityAccepted` and
`quantityRejected` values, and their sum must be greater than zero and still fit
in a 32-bit integer (matching the database check constraint). A product may
appear only once in a receipt. Received quantity is cumulative across
previously posted receipts for the same purchase order and product.

The accepted and rejected quantities both count toward delivered quantity when
checking over-receipt. Only accepted quantity increases inventory. Rejected
quantity is retained on the receipt for inspection/audit but does not create an
inventory movement or increment the stock balance.

`GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT` controls the allowed tolerance.
It is an integer from 0 through 100 and defaults to `0`, meaning the cumulative
accepted-plus-rejected quantity cannot exceed the ordered quantity. For a
non-zero tolerance, the maximum is calculated with integer arithmetic as
`floor(ordered quantity * (100 + tolerance) / 100)`.

## Transaction boundary

The following operations share one Prisma interactive transaction:

1. Claim/lock the scoped idempotency record and validate the active receiver.
2. Lock the purchase-order row and validate order status, order-item membership,
   and cumulative received quantities.
3. Create the posted goods-receipt header and all receipt items.
4. Append one `receipt` inventory movement for each item with accepted quantity
   greater than zero.
5. Upsert inventory balances with atomic additive updates.
6. Update purchase-order state and append purchase-order/goods-receipt audit log
   entries.
7. Store the HTTP `201` response in the completed idempotency record.

Any error before commit rolls back all of these changes, including the receipt
and idempotency claim. The API therefore cannot leave stock movements or
balances behind without the corresponding posted receipt.

## Idempotency

The required key is scoped by operation, purchase-order ID, and authenticated
receiver ID. The database's unique `(operation, idempotency_key)` constraint
therefore allows the same client key to be used independently for another
receiver or another purchase order.

The request fingerprint is SHA-256 over a normalized representation of the
purchase-order ID, receiver ID, receipt header values, and sorted line values.
An unexpired key with the same fingerprint returns the previously persisted
response without creating another receipt or inventory movement. Reusing an
unexpired key with a different fingerprint returns `409 Conflict`. Completed
records are retained for `IDEMPOTENCY_KEY_TTL_SECONDS` (default `86400`,
minimum `60`, maximum `2592000`); after expiry the key can be claimed again.

## Read endpoints

| Method | Endpoint                                           | Permission            |
| ------ | -------------------------------------------------- | --------------------- |
| `GET`  | `/purchase-orders/:purchaseOrderId/goods-receipts` | `goods_receipts.read` |
| `GET`  | `/goods-receipts/:goodsReceiptId`                  | `goods_receipts.read` |

The warehouse role has goods-receipt read/create/post permissions and inventory
read permission. It does not receive purchase-order management or approval
permissions.
