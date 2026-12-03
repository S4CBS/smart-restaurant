ALTER TABLE "tables" ADD COLUMN "min_seats" INTEGER;
UPDATE "tables" SET "min_seats" = LEAST(seats, 1 + seats / 2) WHERE seats > 2;
