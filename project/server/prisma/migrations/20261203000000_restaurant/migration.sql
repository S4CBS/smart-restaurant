-- AlterEnum
ALTER TYPE "TableShape" ADD VALUE 'oval';

-- AlterEnum
ALTER TYPE "ReservationStatus" ADD VALUE 'seated';

-- AlterTable
ALTER TABLE "tables" ADD COLUMN     "archived" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "cancellation_reason" TEXT,
ADD COLUMN     "guestName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "guestPhone" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "BookingHold" (
    "id" UUID NOT NULL,
    "tableId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "guests" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookingHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LayoutWorkspace" (
    "id" INTEGER NOT NULL,
    "published" JSONB NOT NULL,
    "draft" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "editorId" UUID,
    "editUntil" TIMESTAMP(3),

    CONSTRAINT "LayoutWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LayoutRelease" (
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "authorId" UUID,
    "comment" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LayoutRelease_pkey" PRIMARY KEY ("revision")
);

-- CreateIndex
CREATE INDEX "BookingHold_tableId_expiresAt_idx" ON "BookingHold"("tableId", "expiresAt");

-- AddForeignKey
ALTER TABLE "BookingHold" ADD CONSTRAINT "BookingHold_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
