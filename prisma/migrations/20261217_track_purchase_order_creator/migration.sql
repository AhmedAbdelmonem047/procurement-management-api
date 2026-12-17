-- Persist the buyer who created each purchase order so self-approval can be
-- rejected reliably. Historical orders remain nullable because their creator
-- cannot be reconstructed safely from existing data.
ALTER TABLE "purchase_orders"
ADD COLUMN "created_by_id" BIGINT;

CREATE INDEX "idx_purchase_orders_created_by_id"
ON "purchase_orders"("created_by_id");

ALTER TABLE "purchase_orders"
ADD CONSTRAINT "fk_purchase_orders_created_by_user"
FOREIGN KEY ("created_by_id")
REFERENCES "users"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;
