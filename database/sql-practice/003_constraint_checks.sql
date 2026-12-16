-- All test fixtures are created and removed inside one DO statement.
-- Expected constraint violations are caught individually and reported as
-- PASS messages. If a test statement succeeds when it should fail, this script
-- raises an exception and the DO statement rolls back its fixture changes.
-- No permanent test rows are left behind when the script completes.

DO $constraint_checks$
DECLARE
    v_suffix TEXT := REPLACE(gen_random_uuid()::TEXT, '-', '');

    v_email TEXT := 'constraint-check-' || v_suffix || '@example.invalid';
    v_second_email TEXT := 'constraint-check-second-' || v_suffix || '@example.invalid';
    v_supplier_name TEXT := 'Constraint Check Test Supplier ' || v_suffix;
    v_category_name TEXT := 'Constraint Check Test Category ' || v_suffix;
    v_sku TEXT := 'CONSTRAINT-CHECK-' || UPPER(v_suffix);
    v_second_sku TEXT := 'CONSTRAINT-CHECK-SECOND-' || UPPER(v_suffix);

    v_user_id BIGINT;
    v_second_user_id BIGINT;
    v_supplier_id BIGINT;
    v_category_id BIGINT;
    v_product_id BIGINT;
    v_second_product_id BIGINT;
    v_missing_category_id BIGINT;
    v_new_category_id BIGINT;
    v_product_category_id BIGINT;
BEGIN
    RAISE NOTICE 'Starting constraint checks in database: %', current_database();

    IF current_database() <> 'procurement_db' THEN
        RAISE EXCEPTION 'Wrong database. Connect to procurement_db before running this script.';
    END IF;

    -- Create valid fixtures for the negative tests.
    INSERT INTO public.users (email, password_hash)
    VALUES (v_email, 'constraint-check-test-only-not-a-real-password-hash')
    RETURNING id INTO v_user_id;

    INSERT INTO public.users (email, password_hash)
    VALUES (v_second_email, 'constraint-check-test-only-not-a-real-password-hash')
    RETURNING id INTO v_second_user_id;

    INSERT INTO public.suppliers (name)
    VALUES (v_supplier_name)
    RETURNING id INTO v_supplier_id;

    INSERT INTO public.categories (name)
    VALUES (v_category_name)
    RETURNING id INTO v_category_id;

    INSERT INTO public.products (sku, name, category_id, unit_price)
    VALUES (v_sku, 'Constraint Check Test Product ' || v_suffix, v_category_id, 10.00)
    RETURNING id INTO v_product_id;

    INSERT INTO public.products (sku, name, category_id, unit_price)
    VALUES (v_second_sku, 'Second Constraint Check Test Product ' || v_suffix, v_category_id, 20.00)
    RETURNING id INTO v_second_product_id;

    -- INSERT: duplicate user email must violate UNIQUE.
    BEGIN
        INSERT INTO public.users (email, password_hash)
        VALUES (v_email, 'constraint-check-duplicate-email-test');
        RAISE EXCEPTION 'FAIL: duplicate user email was accepted.';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'PASS: duplicate users.email rejected (unique_violation).';
    END;

    -- INSERT: required user email must reject NULL.
    BEGIN
        INSERT INTO public.users (email, password_hash)
        VALUES (NULL, 'constraint-check-null-email-test');
        RAISE EXCEPTION 'FAIL: NULL users.email was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL users.email rejected (not_null_violation).';
    END;

    -- INSERT: email and password hash must not be blank or whitespace-only.
    BEGIN
        INSERT INTO public.users (email, password_hash)
        VALUES ('   ', 'constraint-check-blank-email-test');
        RAISE EXCEPTION 'FAIL: blank users.email was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank users.email rejected (check_violation).';
    END;

    BEGIN
        INSERT INTO public.users (email, password_hash)
        VALUES ('constraint-check-blank-hash-' || v_suffix || '@example.invalid', '   ');
        RAISE EXCEPTION 'FAIL: blank users.password_hash was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank users.password_hash rejected (check_violation).';
    END;

    -- INSERT: required user password hash must reject NULL.
    BEGIN
        INSERT INTO public.users (email, password_hash)
        VALUES ('constraint-check-null-hash-' || v_suffix || '@example.invalid', NULL);
        RAISE EXCEPTION 'FAIL: NULL users.password_hash was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL users.password_hash rejected (not_null_violation).';
    END;

    -- INSERT: required supplier name must reject NULL and whitespace-only values.
    BEGIN
        INSERT INTO public.suppliers (name)
        VALUES (NULL);
        RAISE EXCEPTION 'FAIL: NULL suppliers.name was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL suppliers.name rejected (not_null_violation).';
    END;

    BEGIN
        INSERT INTO public.suppliers (name)
        VALUES ('   ');
        RAISE EXCEPTION 'FAIL: blank suppliers.name was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank suppliers.name rejected (check_violation).';
    END;

    -- INSERT: required category name must reject NULL and whitespace-only values.
    BEGIN
        INSERT INTO public.categories (name)
        VALUES (NULL);
        RAISE EXCEPTION 'FAIL: NULL categories.name was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL categories.name rejected (not_null_violation).';
    END;

    BEGIN
        INSERT INTO public.categories (name)
        VALUES ('   ');
        RAISE EXCEPTION 'FAIL: blank categories.name was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank categories.name rejected (check_violation).';
    END;

    -- INSERT: duplicate category name must violate UNIQUE.
    BEGIN
        INSERT INTO public.categories (name)
        VALUES (v_category_name);
        RAISE EXCEPTION 'FAIL: duplicate categories.name was accepted.';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'PASS: duplicate categories.name rejected (unique_violation).';
    END;

    -- INSERT: product SKU and name must reject NULL.
    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES (NULL, 'Constraint Check Null SKU', v_category_id, 1.00);
        RAISE EXCEPTION 'FAIL: NULL products.sku was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL products.sku rejected (not_null_violation).';
    END;

    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('CONSTRAINT-CHECK-NULL-NAME-' || UPPER(v_suffix), NULL, v_category_id, 1.00);
        RAISE EXCEPTION 'FAIL: NULL products.name was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL products.name rejected (not_null_violation).';
    END;

    -- INSERT: product SKU must reject duplicate and whitespace-only values.
    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES (v_sku, 'CONSTRAINT-CHECK Duplicate SKU', v_category_id, 1.00);
        RAISE EXCEPTION 'FAIL: duplicate products.sku was accepted.';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'PASS: duplicate products.sku rejected (unique_violation).';
    END;

    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('   ', 'CONSTRAINT-CHECK Invalid SKU', v_category_id, 1.00);
        RAISE EXCEPTION 'FAIL: blank products.sku was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank products.sku rejected (check_violation).';
    END;

    -- INSERT: required product category and price must reject NULL.
    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('CONSTRAINT-CHECK-NULL-CAT-' || UPPER(v_suffix), 'Constraint Check Null Category', NULL, 1.00);
        RAISE EXCEPTION 'FAIL: NULL products.category_id was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL products.category_id rejected (not_null_violation).';
    END;

    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('CONSTRAINT-CHECK-NULL-PRICE-' || UPPER(v_suffix), 'Constraint Check Null Price', v_category_id, NULL);
        RAISE EXCEPTION 'FAIL: NULL products.unit_price was accepted.';
    EXCEPTION
        WHEN not_null_violation THEN
            RAISE NOTICE 'PASS: NULL products.unit_price rejected (not_null_violation).';
    END;

    -- INSERT: product price must not be negative.
    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('CONSTRAINT-CHECK-NEG-' || UPPER(v_suffix), 'Constraint Check Negative Price', v_category_id, -0.01);
        RAISE EXCEPTION 'FAIL: negative products.unit_price was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: negative products.unit_price rejected (check_violation).';
    END;

    -- INSERT: product category must reference an existing category.
    SELECT COALESCE(MAX(id), 0) + 1
    INTO v_missing_category_id
    FROM public.categories;

    BEGIN
        INSERT INTO public.products (sku, name, category_id, unit_price)
        VALUES ('CONSTRAINT-CHECK-FK-' || UPPER(v_suffix), 'Constraint Check Invalid Category', v_missing_category_id, 1.00);
        RAISE EXCEPTION 'FAIL: products.category_id accepted a missing category.';
    EXCEPTION
        WHEN foreign_key_violation THEN
            RAISE NOTICE 'PASS: product with nonexistent category rejected (foreign_key_violation).';
    END;

    -- UPDATE: changing a user's email to another user's email must violate UNIQUE.
    BEGIN
        UPDATE public.users
        SET email = v_email
        WHERE id = v_second_user_id;
        RAISE EXCEPTION 'FAIL: duplicate users.email UPDATE was accepted.';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'PASS: duplicate users.email UPDATE rejected (unique_violation).';
    END;

    -- UPDATE: product SKU must remain unique.
    BEGIN
        UPDATE public.products
        SET sku = v_sku
        WHERE id = v_second_product_id;
        RAISE EXCEPTION 'FAIL: duplicate products.sku UPDATE was accepted.';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'PASS: duplicate products.sku UPDATE rejected (unique_violation).';
    END;

    -- UPDATE: product category must continue referencing an existing category.
    BEGIN
        UPDATE public.products
        SET category_id = v_missing_category_id
        WHERE id = v_product_id;
        RAISE EXCEPTION 'FAIL: invalid products.category_id UPDATE was accepted.';
    EXCEPTION
        WHEN foreign_key_violation THEN
            RAISE NOTICE 'PASS: invalid products.category_id UPDATE rejected (foreign_key_violation).';
    END;

    -- UPDATE: product price must not become negative.
    BEGIN
        UPDATE public.products
        SET unit_price = -1.00
        WHERE id = v_product_id;
        RAISE EXCEPTION 'FAIL: negative products.unit_price UPDATE was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: negative products.unit_price UPDATE rejected (check_violation).';
    END;

    -- UPDATE: required product name must not become blank.
    BEGIN
        UPDATE public.products
        SET name = ''
        WHERE id = v_product_id;
        RAISE EXCEPTION 'FAIL: blank products.name UPDATE was accepted.';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'PASS: blank products.name UPDATE rejected (check_violation).';
    END;

    -- DELETE: a category referenced by a product must be protected by RESTRICT.
    BEGIN
        DELETE FROM public.categories
        WHERE id = v_category_id;
        RAISE EXCEPTION 'FAIL: referenced category DELETE was accepted.';
    EXCEPTION
        -- PostgreSQL reports ON DELETE RESTRICT with SQLSTATE 23001
        -- (restrict_violation), which is distinct from 23503
        -- (foreign_key_violation) used by ordinary FK insert/update failures.
        WHEN restrict_violation THEN
            RAISE NOTICE 'PASS: referenced category DELETE rejected (restrict_violation).';
    END;

    -- Positive control: ON UPDATE CASCADE should update the referencing product.
    SELECT COALESCE(MAX(id), 0) + 1
    INTO v_new_category_id
    FROM public.categories;

    UPDATE public.categories
    SET id = v_new_category_id
    WHERE id = v_category_id;

    SELECT category_id
    INTO v_product_category_id
    FROM public.products
    WHERE id = v_product_id;

    IF v_product_category_id IS DISTINCT FROM v_new_category_id THEN
        RAISE EXCEPTION 'FAIL: ON UPDATE CASCADE did not update products.category_id.';
    END IF;

    v_category_id := v_new_category_id;
    RAISE NOTICE 'PASS: category primary-key UPDATE cascaded to products.category_id.';

    -- Remove only the fixtures created by this script, in FK-safe order.
    DELETE FROM public.products
    WHERE id IN (v_product_id, v_second_product_id);

    DELETE FROM public.categories
    WHERE id = v_category_id;

    DELETE FROM public.suppliers
    WHERE id = v_supplier_id;

    DELETE FROM public.users
    WHERE id IN (v_user_id, v_second_user_id);

    RAISE NOTICE 'Constraint checks completed: all expected violations were detected; test fixtures were removed.';
END;
$constraint_checks$;
