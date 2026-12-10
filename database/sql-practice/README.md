# SQL Practice Scripts

Run the scripts in order while connected to `procurement_db`. The scripts are
small, focused exercises; query and verification scripts are read-only unless
their comments explicitly say otherwise.

## Script order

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
| `013_advanced_queries.sql`          | D21 joins, supplier spending, order history, rankings, and running totals.                                          |
| `014_procurement_workflow_seed.sql` | Insert deterministic requester, requisition, purchase-order, order-item, and approval fixtures for the D21 reports. |

## Execution notes

- Run `001` before `002`, then run `003` to test the core constraints.
- Run `004` before exercises that depend on sample suppliers, categories, and
  products. `005` contains CRUD practice and should be used carefully because
  its write statements modify data.
- Run `006` before `007` and `009`, because those exercises use
  `supplier_products`.
- Run `008` before `009`, because purchase orders reference requisitions and
  requisition items.
- Run `009` before `010` and before the D20 queries that reference purchase
  orders.
- `011` contains the four D20-T4 practice queries. `012` verifies that the
  two supplier-query approaches return the same suppliers and that the two
  product-price approaches return the same products.
- Run `014_procurement_workflow_seed.sql` after `008`, `009`, and `010` have
  created the requisition, order, and approval tables and after the supplier
  offers exist. It creates only workflow fixtures; it does not duplicate the
  existing suppliers, products, or supplier-product offers.
- Run `014` before `013` the first time you want meaningful D21 report output.
  The D21 queries are read-only and can be run repeatedly after seeding.
- Review the comments at the top of each file for assumptions and dependencies.

## D17 constraint-check behavior

`003_constraint_checks.sql` runs controlled `INSERT`, `UPDATE`, and `DELETE`
attempts inside a PostgreSQL `DO` block. It creates uniquely named fixture
rows, tests each expected constraint failure in an isolated exception block,
prints a `PASS` notice for each correctly rejected operation, verifies the
positive `ON UPDATE CASCADE` behavior, and removes only its own fixture rows.

If an invalid operation unexpectedly succeeds, the script raises a `FAIL`
exception and rolls back its fixture changes.
