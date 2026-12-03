ALTER TABLE "reservations" ADD COLUMN "confirmation_key" CHAR(64);
CREATE UNIQUE INDEX "reservations_confirmation_key_key" ON "reservations"("confirmation_key");
