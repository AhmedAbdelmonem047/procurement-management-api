# Normalization and Data Retention Decisions

## Scope

This note documents the relational design used by the SQL practice schema in
`database/sql-practice/`. It covers the core entities and the procurement
workflow tables created through D20:

- `users`, `suppliers`, `categories`, and `products`
- `supplier_products`
- `purchase_requisitions` and `purchase_requisition_items`
- `purchase_orders` and `purchase_order_items`
- `purchase_order_approvals`

The design is a learning-stage PostgreSQL schema for the Procurement Management
API. It is not yet the final production schema or the Prisma migration model.

## 1. First Normal Form (1NF)

The tables satisfy the intended 1NF structure:

- Each column stores one scalar value; the schema does not put lists of products,
  supplier IDs, approvers, or statuses into a delimited text/JSON field.
- Repeating product lines are stored as separate rows in
  `purchase_requisition_items` and `purchase_order_items`.
- The many-to-many supplier/product relationship is represented by one row per
  offer in `supplier_products`.
- Each completed approval decision is a separate row in
  `purchase_order_approvals`. Approval history is not stored as one mutable
  field on `purchase_orders`.
- Every table has a primary key. Unique constraints additionally identify
  important business relationships, such as one supplier/product pair per
  `supplier_products` row and one product per requisition/order.

This keeps values addressable, filterable, joinable, and independently
constrainable.

## 2. Second Normal Form (2NF)

The design separates attributes that belong to relationships from attributes
that belong to the participating entities:

| Table                        | Business/candidate key                  | Attributes that depend on that relationship      |
| ---------------------------- | --------------------------------------- | ------------------------------------------------ |
| `supplier_products`          | `(supplier_id, product_id)`             | `supplier_sku`, `unit_price`, timestamps         |
| `purchase_requisition_items` | `(purchase_requisition_id, product_id)` | Requested `quantity`                             |
| `purchase_order_items`       | `(purchase_order_id, product_id)`       | Ordered `quantity`, agreed `unit_price` snapshot |

The schema uses surrogate identity primary keys (`id`) for these tables while
also enforcing the business keys above with `UNIQUE` constraints. The unique
constraints prevent duplicate relationship rows.

### Controlled 2NF exception in `purchase_order_items`

`purchase_order_items` also stores `purchase_requisition_id` and `supplier_id`.
Those values are already determined by `purchase_order_id` in the parent
`purchase_orders` row:

- `purchase_order_id -> purchase_requisition_id`
- `purchase_order_id -> supplier_id`

The line-level business key is `(purchase_order_id, product_id)`, so these two
context columns depend on only part of that key. Under the natural composite
key, this is a partial dependency and therefore a deliberate 2NF exception.

The columns are repeated so the schema can use composite foreign keys to
enforce all of the following in the database:

1. The line's order, requisition, and supplier match the same order header.
2. The product belongs to the referenced requisition.
3. The supplier offers the referenced product in `supplier_products`.

These columns are **controlled duplicated context**, not historical snapshots.
They are protected by the composite foreign keys and must always match the
parent order. They must not be independently edited by application code.

A more strictly normalized alternative would remove `purchase_requisition_id`
and `supplier_id` from `purchase_order_items`, retain
`(purchase_order_id, product_id)`, and validate requisition membership and
supplier eligibility through joins, a trigger, or application transaction
logic. The current design chooses stronger declarative composite-FK checks at
the cost of repeating two context values.

## 3. Third Normal Form (3NF)

Most descriptive attributes are stored with the entity or relationship they
describe, rather than being copied into downstream workflow rows:

- Supplier name and contact details stay in `suppliers`.
- Product SKU, name, category, and product-level price stay in `products`.
- Category name and description stay in `categories`.
- User email and account attributes stay in `users`.
- Requisition requester and status stay in `purchase_requisitions`.
- Supplier offer details stay in `supplier_products`.
- Purchase-order lifecycle status stays in `purchase_orders`.
- Individual approval decisions stay in `purchase_order_approvals`.

Order and requisition lines reference products by ID; they do not copy product
names, global SKUs, category names, supplier names, requester names, or
approver names. This avoids update anomalies when descriptive master data
changes.

### 3NF qualification

The same `purchase_order_items` context columns described in the 2NF section
also create a transitive dependency:

`purchase_order_items.id -> purchase_order_id -> purchase_requisition_id, supplier_id`

The current order-line table is therefore not strictly 3NF with respect to
those duplicated context columns. This is an acknowledged, constrained
denormalization introduced for the composite foreign-key integrity described
above. The rest of the model is structured to keep non-key descriptive
attributes with their owning entity or relationship.

## 4. Deliberate snapshots versus duplicated data

### Deliberate historical price snapshot

`purchase_order_items.unit_price` is a deliberate snapshot of the agreed price
for that specific order line when the purchase order is created.

It has a different meaning from these two fields:

- `products.unit_price`: product-level/reference price in the product catalog.
- `supplier_products.unit_price`: the supplier's current offer price for that
  product.
- `purchase_order_items.unit_price`: the agreed price captured for this order
  line.

The three columns may contain the same number at a particular moment, but they
represent different business facts and are not interchangeable. A later
supplier price update must not rewrite the price of an existing purchase
order. The application should populate the order-line snapshot from the
selected supplier offer at order creation and treat it as fixed after the
order is issued, with any later amendment handled through an explicit,
auditable workflow.

The current SQL schema stores the snapshot value but does not itself prohibit
an authorized SQL update to it. Immutability after issue is therefore a
business/application rule to enforce and test in the API.

### Similar values with different meanings

- `purchase_requisition_items.quantity` is the quantity requested.
  `purchase_order_items.quantity` is the quantity ordered from one supplier.
  They are separate facts: a requisition can be split across suppliers or
  ordered in more than one purchase order, and the ordered quantity need not
  equal the original requested quantity on each order line.
- `purchase_orders.status` is the current purchase-order lifecycle state.
  `purchase_order_approvals.status` is the outcome of one recorded approval
  decision. The values can overlap (for example, `approved`), but one is the
  current order state and the other is an event in the decision history.
  The application must update the current order state and append the approval
  record consistently in one database transaction.
- `products.sku` is the catalog SKU. `supplier_products.supplier_sku` is a
  supplier-specific code for the same product; it is intentionally not a copy
  of the catalog SKU.

### Controlled duplicated context (not snapshots)

As documented above, `purchase_order_items.purchase_requisition_id` and
`purchase_order_items.supplier_id` repeat values available through the parent
order. They are not historical values and must not diverge from the parent.
Their purpose is to support composite foreign keys that enforce the line's
order/requisition/supplier context.

### Values intentionally derived rather than stored

- Line value is derived as `quantity * unit_price`.
- Purchase-order total is derived from the sum of its line values.
- These totals are not stored as additional columns in the current schema,
  avoiding update anomalies when a line changes.

If a future requirement calls for legally significant invoice totals, tax
rounding, discounts, or multi-currency accounting snapshots, those facts should
be designed explicitly with their currency, calculation rules, and audit
requirements instead of adding an unexplained duplicate total.

## 5. Key integrity rules to preserve in the API

1. Populate `purchase_order_items.unit_price` from the selected
   `supplier_products.unit_price` when creating the order item; do not
   automatically synchronize it when the supplier's current offer changes.
2. Never allow the duplicated `purchase_requisition_id` or `supplier_id` on an
   order item to differ from its `purchase_orders` header. The composite FK
   constraints already enforce this at the database level.
3. Enforce that total ordered quantities across purchase orders do not exceed
   the allowed requisition quantity. This is a cross-row/workflow rule and is
   not enforced by the current simple CHECK constraints.
4. Insert a new `purchase_order_approvals` row for each completed decision;
   do not overwrite an earlier decision. Keep the order's current lifecycle
   status synchronized in the same transaction.
5. Calculate line and order totals from stored quantities and unit-price
   snapshots. Do not trust client-supplied totals.

## 6. Summary

The schema uses 1NF throughout and separates entity data from associative
relationship data to support 2NF and 3NF. The explicit exception is the
controlled repetition of requisition and supplier context in
`purchase_order_items`, which enables composite foreign keys. The agreed
purchase-order line price is a separate, intentional historical snapshot—not
accidental duplication. Other descriptive master data and calculated totals
are not copied into workflow lines.

Related schema scripts: `006_supplier_products.sql`,
`008_purchase_requisitions.sql`, `009_purchase_orders.sql`, and
`010_purchase_order_approvals.sql`.
