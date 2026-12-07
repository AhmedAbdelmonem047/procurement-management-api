# SQL Practice Scripts

Run these scripts in order while connected to the `procurement_db` database:

1. `001_core_tables.sql` creates `users`, `suppliers`, `categories`, and `products`, including their primary keys and the `products.category_id` foreign key.
2. `002_constraints.sql` adds required-field rules, uniqueness, non-blank and non-negative CHECK constraints, and explicit foreign-key actions.
3. `003_constraint_checks.sql` validates the constraints with deliberately invalid `INSERT`, `UPDATE`, and `DELETE` statements. It also checks the positive `ON UPDATE CASCADE` behavior.

## D17-T5 test behavior

The third script is one PostgreSQL `DO` statement. It creates uniquely named fixture rows, tests each expected constraint failure in an isolated PL/pgSQL exception block, prints a `PASS` notice for each correctly rejected operation, verifies the category-key cascade, and deletes only the fixture rows it created.

If an invalid operation unexpectedly succeeds, the script raises a `FAIL` exception. The `DO` statement then rolls back its fixture changes. A successful run ends with a notice that all expected violations were detected and the fixtures were removed.

The initial model intentionally does not create a supplier-to-product join table; that relationship is part of a later database exercise.
