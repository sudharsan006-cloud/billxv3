-- Migration 0004: Unified Company Inventory, Locations, Broken Status, Storekeeper Role & SparePart Ledger

ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'STOREKEEPER';
ALTER TYPE "EquipmentStatus" ADD VALUE IF NOT EXISTS 'BROKEN';

DO $$ BEGIN
  CREATE TYPE "LocationType" AS ENUM ('CENTRAL_WAREHOUSE', 'PROJECT_SITE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SparePartMovementType" AS ENUM ('OPENING', 'RECEIPT', 'ISSUE', 'ADJUSTMENT', 'REVERSAL');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Vendor" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "PurchaseOrder" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "GoodsReceiptNote" ALTER COLUMN "projectId" DROP NOT NULL;

CREATE TABLE IF NOT EXISTS "Location" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(50) NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "locationType" "LocationType" NOT NULL DEFAULT 'CENTRAL_WAREHOUSE',
  "projectId" TEXT,
  "address" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Location_code_key" ON "Location"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "Location_projectId_key" ON "Location"("projectId");
ALTER TABLE "Location" DROP CONSTRAINT IF EXISTS "Location_projectId_fkey";
ALTER TABLE "Location" ADD CONSTRAINT "Location_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "locationId" TEXT;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "batchNo" VARCHAR(80);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(400);
CREATE INDEX IF NOT EXISTS "MaterialStockLedger_locationId_materialId_idx" ON "MaterialStockLedger"("locationId", "materialId");
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_locationId_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ProjectMaterialAllocation" (
  "id" TEXT NOT NULL,
  "materialId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "locationId" TEXT,
  "ledgerEntryId" TEXT,
  "allocatedQty" DECIMAL(15,3) NOT NULL,
  "remarks" TEXT,
  "allocatedById" TEXT,
  "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectMaterialAllocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectMaterialAllocation_ledgerEntryId_key" ON "ProjectMaterialAllocation"("ledgerEntryId");
CREATE INDEX IF NOT EXISTS "ProjectMaterialAllocation_projectId_materialId_allocatedAt_idx"
  ON "ProjectMaterialAllocation"("projectId", "materialId", "allocatedAt");
ALTER TABLE "ProjectMaterialAllocation" DROP CONSTRAINT IF EXISTS "ProjectMaterialAllocation_materialId_fkey";
ALTER TABLE "ProjectMaterialAllocation" ADD CONSTRAINT "ProjectMaterialAllocation_materialId_fkey"
  FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMaterialAllocation" DROP CONSTRAINT IF EXISTS "ProjectMaterialAllocation_projectId_fkey";
ALTER TABLE "ProjectMaterialAllocation" ADD CONSTRAINT "ProjectMaterialAllocation_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMaterialAllocation" DROP CONSTRAINT IF EXISTS "ProjectMaterialAllocation_locationId_fkey";
ALTER TABLE "ProjectMaterialAllocation" ADD CONSTRAINT "ProjectMaterialAllocation_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProjectMaterialAllocation" DROP CONSTRAINT IF EXISTS "ProjectMaterialAllocation_ledgerEntryId_fkey";
ALTER TABLE "ProjectMaterialAllocation" ADD CONSTRAINT "ProjectMaterialAllocation_ledgerEntryId_fkey"
  FOREIGN KEY ("ledgerEntryId") REFERENCES "MaterialStockLedger"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "assetType" VARCHAR(60) NOT NULL DEFAULT 'MACHINERY';
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "registrationNumber" VARCHAR(80);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "chassisNumber" VARCHAR(80);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "manufactureYear" INTEGER;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "insuranceExpiry" DATE;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "ownerName" VARCHAR(150);

ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "releasedAt" TIMESTAMP(3);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "releaseReason" VARCHAR(300);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "assignedById" TEXT;
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_equipmentId_status_idx" ON "EquipmentAssignment"("equipmentId", "status");

ALTER TABLE "EquipmentMaintenance" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "scheduledDate" DATE;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "status" VARCHAR(30) NOT NULL DEFAULT 'COMPLETED';
CREATE INDEX IF NOT EXISTS "EquipmentMaintenance_equipmentId_serviceDate_idx" ON "EquipmentMaintenance"("equipmentId", "serviceDate");

ALTER TABLE "SparePart" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "SparePartUsage" ALTER COLUMN "projectId" DROP NOT NULL;

CREATE TABLE IF NOT EXISTS "SparePartLedger" (
  "id" TEXT NOT NULL,
  "projectId" TEXT,
  "sparePartId" TEXT NOT NULL,
  "maintenanceId" TEXT,
  "movementType" "SparePartMovementType" NOT NULL,
  "quantityDelta" DECIMAL(12,2) NOT NULL,
  "unitCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "totalCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "remarks" TEXT,
  "recordedById" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SparePartLedger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SparePartLedger_sparePartId_occurredAt_idx" ON "SparePartLedger"("sparePartId", "occurredAt");
ALTER TABLE "SparePartLedger" DROP CONSTRAINT IF EXISTS "SparePartLedger_projectId_fkey";
ALTER TABLE "SparePartLedger" ADD CONSTRAINT "SparePartLedger_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SparePartLedger" DROP CONSTRAINT IF EXISTS "SparePartLedger_sparePartId_fkey";
ALTER TABLE "SparePartLedger" ADD CONSTRAINT "SparePartLedger_sparePartId_fkey"
  FOREIGN KEY ("sparePartId") REFERENCES "SparePart"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SparePartLedger" DROP CONSTRAINT IF EXISTS "SparePartLedger_maintenanceId_fkey";
ALTER TABLE "SparePartLedger" ADD CONSTRAINT "SparePartLedger_maintenanceId_fkey"
  FOREIGN KEY ("maintenanceId") REFERENCES "EquipmentMaintenance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
