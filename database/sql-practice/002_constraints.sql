-- Add required fields, uniqueness, CHECK constraints,
-- and explicit foreign-key deletion/update behavior.
-- Run this script after 001_core_tables.sql and before inserting practice data.
-- This script is safe to re-run against the same schema.

BEGIN;

-- Required fields. Identity primary keys are already NOT NULL.
ALTER TABLE public.users
    ALTER COLUMN email SET NOT NULL,
    ALTER COLUMN password_hash SET NOT NULL,
    ALTER COLUMN is_active SET NOT NULL,
    ALTER COLUMN created_at SET NOT NULL,
    ALTER COLUMN updated_at SET NOT NULL;

ALTER TABLE public.suppliers
    ALTER COLUMN name SET NOT NULL,
    ALTER COLUMN is_active SET NOT NULL,
    ALTER COLUMN created_at SET NOT NULL,
    ALTER COLUMN updated_at SET NOT NULL;

ALTER TABLE public.categories
    ALTER COLUMN name SET NOT NULL;

ALTER TABLE public.products
    ALTER COLUMN sku SET NOT NULL,
    ALTER COLUMN name SET NOT NULL,
    ALTER COLUMN category_id SET NOT NULL,
    ALTER COLUMN unit_price SET NOT NULL,
    ALTER COLUMN is_active SET NOT NULL,
    ALTER COLUMN created_at SET NOT NULL,
    ALTER COLUMN updated_at SET NOT NULL;

-- Unique constraints. Names are checked so this script can be re-run.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_users_email'
          AND conrelid = 'public.users'::regclass
    ) THEN
        ALTER TABLE public.users
            ADD CONSTRAINT uq_users_email UNIQUE (email);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_categories_name'
          AND conrelid = 'public.categories'::regclass
    ) THEN
        ALTER TABLE public.categories
            ADD CONSTRAINT uq_categories_name UNIQUE (name);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_products_sku'
          AND conrelid = 'public.products'::regclass
    ) THEN
        ALTER TABLE public.products
            ADD CONSTRAINT uq_products_sku UNIQUE (sku);
    END IF;
END;
$$;

-- Reject strings that contain only whitespace.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_users_email_not_blank'
          AND conrelid = 'public.users'::regclass
    ) THEN
        ALTER TABLE public.users
            ADD CONSTRAINT chk_users_email_not_blank
            CHECK (BTRIM(email) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_users_password_hash_not_blank'
          AND conrelid = 'public.users'::regclass
    ) THEN
        ALTER TABLE public.users
            ADD CONSTRAINT chk_users_password_hash_not_blank
            CHECK (BTRIM(password_hash) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_suppliers_name_not_blank'
          AND conrelid = 'public.suppliers'::regclass
    ) THEN
        ALTER TABLE public.suppliers
            ADD CONSTRAINT chk_suppliers_name_not_blank
            CHECK (BTRIM(name) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_categories_name_not_blank'
          AND conrelid = 'public.categories'::regclass
    ) THEN
        ALTER TABLE public.categories
            ADD CONSTRAINT chk_categories_name_not_blank
            CHECK (BTRIM(name) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_products_sku_not_blank'
          AND conrelid = 'public.products'::regclass
    ) THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_sku_not_blank
            CHECK (BTRIM(sku) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_products_name_not_blank'
          AND conrelid = 'public.products'::regclass
    ) THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_name_not_blank
            CHECK (BTRIM(name) <> '');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_products_unit_price_non_negative'
          AND conrelid = 'public.products'::regclass
    ) THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_unit_price_non_negative
            CHECK (unit_price >= 0);
    END IF;
END;
$$;

-- category_id is mandatory, so restrict category deletion while products use it.
-- Cascade updates to the referenced category key if it is ever changed.
ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS fk_products_category;

ALTER TABLE public.products
    ADD CONSTRAINT fk_products_category
    FOREIGN KEY (category_id)
    REFERENCES public.categories (id)
    ON UPDATE CASCADE
    ON DELETE RESTRICT;

COMMIT;
