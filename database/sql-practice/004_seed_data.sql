-- Run after 001_core_tables.sql, 002_constraints.sql, and 003_constraint_checks.sql.
-- Re-running this script sequentially does not create duplicate seed rows.
-- Prices are sample numeric amounts; the current schema does not define a currency.

BEGIN;

-- Suppliers do not have a UNIQUE constraint on name in the core-table schema.
-- Use a stable name check so repeated local runs do not insert them again.
INSERT INTO public.suppliers (
    name, contact_email, contact_phone, is_active, created_at, updated_at
)
SELECT
    seed.name,
    seed.contact_email,
    seed.contact_phone,
    TRUE,
    TIMESTAMPTZ '2026-01-15 09:00:00+00',
    TIMESTAMPTZ '2026-01-15 09:00:00+00'
FROM (
    VALUES
        ('Atlas Office Supplies', 'sales@atlas-office.example', '+20-000-000-0101'),
        ('Cedar IT Distribution', 'contact@cedar-it.example', '+20-000-000-0102'),
        ('Delta Network Systems', 'sales@delta-network.example', '+20-000-000-0103'),
        ('Harbor Safety Products', 'orders@harbor-safety.example', '+20-000-000-0104')
) AS seed(name, contact_email, contact_phone)
WHERE NOT EXISTS (
    SELECT 1
    FROM public.suppliers AS existing
    WHERE existing.name = seed.name
);

-- Category names are unique, so ON CONFLICT makes this section repeatable.
INSERT INTO public.categories (name, description)
VALUES
    ('Office Supplies', 'Paper, furniture, and everyday office consumables.'),
    ('IT Equipment', 'Computers, monitors, and general-purpose IT hardware.'),
    ('Networking', 'Routers, switches, and network infrastructure equipment.'),
    ('Safety Equipment', 'Personal protective equipment and workplace safety items.')
ON CONFLICT (name) DO UPDATE
SET description = EXCLUDED.description;

-- Resolve category IDs by their stable names instead of assuming identity values.
-- Product SKUs are unique, so ON CONFLICT updates the existing seed product.
INSERT INTO public.products (
    sku, name, category_id, unit_price, is_active, created_at, updated_at
)
SELECT
    seed.sku,
    seed.name,
    category.id,
    seed.unit_price,
    TRUE,
    TIMESTAMPTZ '2026-01-15 09:00:00+00',
    TIMESTAMPTZ '2026-01-15 09:00:00+00'
FROM (
    VALUES
        ('OFF-PAPER-A4-001', 'A4 Copy Paper (500 Sheets)', 'Office Supplies', 180.00::NUMERIC),
        ('OFF-CHAIR-001', 'Ergonomic Office Chair', 'Office Supplies', 3200.00::NUMERIC),
        ('IT-LAPTOP-001', 'Business Laptop 14-inch', 'IT Equipment', 28500.00::NUMERIC),
        ('IT-MONITOR-001', '24-inch IPS Monitor', 'IT Equipment', 6500.00::NUMERIC),
        ('NET-SWITCH-001', '24-Port Gigabit Ethernet Switch', 'Networking', 7800.00::NUMERIC),
        ('NET-ROUTER-001', 'Business Router', 'Networking', 12500.00::NUMERIC),
        ('SAFE-GLOVES-001', 'Industrial Safety Gloves', 'Safety Equipment', 95.00::NUMERIC),
        ('SAFE-HELMET-001', 'Industrial Safety Helmet', 'Safety Equipment', 420.00::NUMERIC)
) AS seed(sku, name, category_name, unit_price)
JOIN public.categories AS category
    ON category.name = seed.category_name
ON CONFLICT (sku) DO UPDATE
SET
    name = EXCLUDED.name,
    category_id = EXCLUDED.category_id,
    unit_price = EXCLUDED.unit_price,
    is_active = EXCLUDED.is_active,
    created_at = EXCLUDED.created_at,
    updated_at = EXCLUDED.updated_at;

COMMIT;
