# SQL Practice Scripts

Run the scripts in order while connected to `procurement_db`. The scripts are
small, focused exercises; query and verification scripts are read-only unless
their comments explicitly say otherwise.

## Fresh database rebuild

`setup.sql` is the canonical, consolidated DDL entry point for a fresh schema.
It creates all 15 tables and their constraints/indexes in one transaction by
combining the DDL from `001`, `002`, `006`, `008`, `009`, `010`, `016`, and
`015`. Do not run those component DDL files again after `setup.sql` during a
fresh rebuild; they remain available as focused learning exercises.

Only rebuild a local, disposable database. Before dropping anything, confirm
that the maintenance connection points to your local PostgreSQL server and
that `procurement_db` contains no data you need to keep.

Example commands (PowerShell or a terminal with PostgreSQL client tools):

```bash
psql -h localhost -p 5432 -d postgres -c "SELECT current_database(), inet_server_addr(), inet_server_port();"
dropdb -h localhost -p 5432 --if-exists procurement_db
createdb -h localhost -p 5432 procurement_db

psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/setup.sql
psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/003_constraint_checks.sql
psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/004_seed_data.sql
```

`setup.sql` also checks `current_database()` and raises an exception unless the
connection is to `procurement_db`. The surrounding transaction ensures that a
failed database-name guard or DDL statement does not leave a partially created
schema.

After seeding, verify that the four suppliers, four categories, and eight
products exist. `003_constraint_checks.sql` should print PASS notices for its
expected core-table constraint violations and remove its own temporary test
rows.

Use this catalog query to verify that all 15 application tables and their
declared constraints were created:

```sql
SELECT
    (
        SELECT COUNT(*)
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
          AND table_name = ANY (ARRAY[
              'users', 'suppliers', 'categories', 'products', 'supplier_products',
              'purchase_requisitions', 'purchase_requisition_items',
              'purchase_orders', 'purchase_order_items', 'purchase_order_approvals',
              'goods_receipts', 'goods_receipt_items', 'inventory_balances',
              'inventory_movements', 'idempotency_records'
          ])
    ) AS application_tables_present,
    COUNT(*) FILTER (WHERE contype = 'p') AS primary_key_constraints,
    COUNT(*) FILTER (WHERE contype = 'f') AS foreign_key_constraints,
    COUNT(*) FILTER (WHERE contype = 'u') AS unique_constraints,
    COUNT(*) FILTER (WHERE contype = 'c') AS check_constraints
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace;
```

On a clean schema, expected results are `15` application tables, `15` primary
keys, `22` foreign keys, `13` unique constraints, and `30` CHECK constraints.

To exercise the approval and receiving/inventory transaction paths end to end,
add the separate supplier-offer and workflow fixtures, then run the existing
transaction exercises:

```bash
psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/007_aggregate_queries.sql
psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/014_procurement_workflow_seed.sql
psql -h localhost -p 5432 -d procurement_db -v ON_ERROR_STOP=1 -f database/sql-practice/017_transactions.sql
```

The final `017` approval and goods-receipt examples include both COMMIT and
ROLLBACK cases. The COMMIT cases intentionally persist their sample decision
and partial receipt; the ROLLBACK cases must leave no approval/receipt,
inventory-movement, balance, order-status, or idempotency changes from those
rolled-back operations.

Use this canonical rebuild workflow only for a confirmed disposable local
database. The commands above are instructions for your local PostgreSQL
instance; the project archive cannot execute destructive commands on your PC.

## Script inventory

| Script      | Purpose                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `setup.sql` | Canonical atomic DDL build for a fresh database; consolidates the schema/table/index DDL from the component files listed above. |

The remaining numbered scripts are focused exercises and incremental source files:

| Script                              | Purpose                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `001_core_tables.sql`               | Create `users`, `suppliers`, `categories`, and `products`.                                                          |
| `002_constraints.sql`               | Add required-field, unique, CHECK, and foreign-key rules.                                                           |
| `003_constraint_checks.sql`         | Verify core-table constraints with controlled test rows.                                                            |
| `004_seed_data.sql`                 | Insert deterministic sample suppliers, categories, and products.                                                    |
| `005_crud_queries.sql`              | Practice INSERT, SELECT, UPDATE, and DELETE operations.                                                             |
| `006_supplier_products.sql`         | Create the supplier/product many-to-many table with supplier-specific SKU and price.                                |
| `007_aggregate_queries.sql`         | Practice `GROUP BY`, `HAVING`, counts, and supplier/product aggregates.                                             |
| `008_purchase_requisitions.sql`     | Create purchase requisition headers and requested product lines.                                                    |
| `009_purchase_orders.sql`           | Create purchase order headers and supplier-specific order lines.                                                    |
| `010_purchase_order_approvals.sql`  | Store each purchase-order approval decision as a separate historical record.                                        |
| `011_subqueries_ctes.sql`           | Practice subqueries and CTEs for suppliers with no orders and products above average price.                         |
| `012_verify_subqueries_ctes.sql`    | Compare the alternative query approaches and verify their result sets.                                              |
| `013_advanced_queries.sql`          | Procurement reporting joins, supplier spending, order history, rankings, and running totals.                                          |
| `014_procurement_workflow_seed.sql` | Insert deterministic requester, requisition, purchase-order, order-item, and approval fixtures for supplier purchase-order reports. |
| `015_query_indexes.sql`             | Add only the indexes justified by the current query workload and foreign-key lookups.                               |
| `016_receiving_inventory.sql`       | Create goods receipts, receipt items, inventory movements/balances, and idempotency records.                        |
| `017_transactions.sql`              | Practice atomic approval decisions and goods-receipt/inventory writes with `BEGIN`, `COMMIT`, and `ROLLBACK`.       |

## Execution notes

- Run `001` before `002`, then run `003` to test the core constraints.
- Run `004` before exercises that depend on sample suppliers, categories, and
  products. `005` contains CRUD practice and should be used carefully because
  its write statements modify data.
- Run `006` before `007` and `009`, because those exercises use
  `supplier_products`.
- Run `008` before `009`, because purchase orders reference requisitions and
  requisition items.
- Run `009` before `010` and before the later queries that reference purchase orders.
- `011` contains the four subquery and CTE practice queries. `012` verifies that the
  two supplier-query approaches return the same suppliers and that the two
  product-price approaches return the same products.
- Run `014_procurement_workflow_seed.sql` after `008`, `009`, and `010` have
  created the requisition, order, and approval tables and after the supplier
  offers exist. It creates only workflow fixtures; it does not duplicate the
  existing suppliers, products, or supplier-product offers.
- Run `014` before `013` the first time you want meaningful supplier purchase-order reporting output.
  The reporting queries are read-only and can be run repeatedly after seeding.
- Run `016_receiving_inventory.sql` after `001`/`002`, `006`, `008`, and `009` have created its user, product, and purchase-order dependencies. It does not depend on the approval table or the reporting queries and seed data in `010`–`015`.
- `016` allows multiple receipts per purchase order and uses composite foreign keys to ensure receipt items match both the receipt header and the exact purchase-order product line. Cross-row over-receipt checks and atomic ledger/balance updates remain application-transaction responsibilities.

- Run `017_transactions.sql` after `014_procurement_workflow_seed.sql` and
  `016_receiving_inventory.sql`. It uses the reporting requester, approver, Cedar
  laptop offer, and seeded Cedar/Atlas purchase orders. The setup section adds
  one dedicated approval-practice requisition and purchase order; rerunning
  that setup resets only that practice order to `pending_approval`.
- In `017`, the approval COMMIT block persists both the order status and its
  approval-history row. The approval ROLLBACK block simulates a later decision
  round and then undoes both changes. The goods-receipt COMMIT block posts a
  partial monitor receipt and updates the receipt ledger, inventory balance,
  purchase-order status, and idempotency response atomically. The final block
  performs the equivalent writes for an Atlas paper receipt and rolls them all
  back; its final queries verify that the receipt and idempotency key are absent
  and let you compare the stock balance/ledger before and after.
- The examples use stable transaction delivery-reference/idempotency markers and avoid
  double-incrementing inventory when the committed receipt block is rerun.
  `supplier_delivery_reference` itself is not UNIQUE in the current schema, so
  the sample's `NOT EXISTS` guard is an exercise convenience rather than a
  concurrency-safe business constraint. The application's idempotency key and
  transaction/locking strategy must handle concurrent requests.

- Review the comments at the top of each file for assumptions and dependencies.

## Constraint-check exercise behavior

`003_constraint_checks.sql` runs controlled `INSERT`, `UPDATE`, and `DELETE`
attempts inside a PostgreSQL `DO` block. It creates uniquely named fixture
rows, tests each expected constraint failure in an isolated exception block,
prints a `PASS` notice for each correctly rejected operation, verifies the
positive `ON UPDATE CASCADE` behavior, and removes only its own fixture rows.

If an invalid operation unexpectedly succeeds, the script raises a `FAIL`
exception and rolls back its fixture changes.
