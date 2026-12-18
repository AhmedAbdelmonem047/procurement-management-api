# Initial Database Design

## Purpose and scope

Use PostgreSQL as the source of truth for procurement data. Start with four core tables for the first SQL exercise: `users`, `suppliers`, `categories`, and `products`. This is an initial logical design, not the final ERD or a migration script.

## Core tables

| Table        | Purpose                                      | Key columns and constraints                                                                                                            |
| ------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `users`      | People who sign in to the system             | `id` primary key; `email` required and unique; `password_hash` required; `is_active`; timestamps                                       |
| `suppliers`  | Organizations that provide goods or services | `id` primary key; `name` required; optional contact email and phone; `is_active`; timestamps                                           |
| `categories` | Product classification                       | `id` primary key; `name` required and unique; optional description                                                                     |
| `products`   | Items that may be requested or purchased     | `id` primary key; `sku` required and unique; `name` required; `category_id` foreign key; `unit_price` numeric; `is_active`; timestamps |

## Initial relationships

- One category can classify many products.
- Each product belongs to one category in the initial model (`products.category_id` references `categories.id`).
- Supplier-to-product sourcing is expected to become many-to-many through a future `supplier_products` table, which can hold supplier-specific product codes and prices. It is intentionally outside the first four-table exercise.
- Users will later connect to role and permission records for authorization; detailed RBAC tables are part of the expanded application schema.

## Supplier–Product Relationship

Suppliers and products have a many-to-many relationship
implemented through the `supplier_products` associative table.

- One supplier can offer multiple products.
- One product can be offered by multiple suppliers.
- Each association stores a supplier-specific SKU and price.
- `(supplier_id, product_id)` is unique.
- `(supplier_id, supplier_sku)` is unique.
- Supplier-specific prices must be greater than zero.
- Foreign keys use ON UPDATE CASCADE and ON DELETE RESTRICT.

The `products.unit_price` field represents a product-level
price, while `supplier_products.unit_price` represents
the price offered by a particular supplier.

## Integrity and modelling rules

- Use primary keys for every table and foreign keys for relationships.
- Enforce unique user emails, product SKUs, and category names at the database level.
- Store monetary values with a fixed-precision type such as `NUMERIC(12,2)`, not floating-point types. Add a non-negative check for prices.
- Make required business fields `NOT NULL`; add indexes to foreign keys and frequently queried columns when justified by actual query patterns.
- Use timezone-aware timestamps for created/updated records.
- Prefer restrictive foreign-key behavior for referenced categories so a category with products cannot be removed accidentally; archive records when appropriate instead of deleting referenced business data.

## Planned extensions

As procurement workflows are implemented, the model is expected to add purchase requisitions and their items, purchase orders and their items, approvals, goods receipts, inventory movements, supplier-product associations, and audit logs. Their relationships and transaction boundaries will be specified in the ERD before those tables are implemented.

## Design status

This note is a starting point for SQL practice. Validate the model while creating the tables and constraints, then expand it into the project ERD and Prisma schema. Do not treat this note as a completed production schema.
