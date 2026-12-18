-- Categories use soft archiving so products and historical procurement rows
-- retain their category foreign-key reference.
ALTER TABLE
    "categories"
ADD
    COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;