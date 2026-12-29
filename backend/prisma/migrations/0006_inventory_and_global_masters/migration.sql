-- Migration 0006: Inventory & Global Master Data Enhancements (Additive & Backward-Compatible)

ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'CONSUMPTION';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'PURCHASE_RETURN';

-- Lookup updatedAt
ALTER TABLE "UnitOfMeasurement" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "MaterialCategory" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "GstSlab" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Warehouse extended address & configurable location types
ALTER TABLE "WarehouseLocation" ALTER COLUMN "locationType" TYPE VARCHAR(40);
ALTER TABLE "WarehouseLocation" ADD COLUMN IF NOT EXISTS "addressLine1" VARCHAR(250);
ALTER TABLE "WarehouseLocation" ADD COLUMN IF NOT EXISTS "district" VARCHAR(100);
ALTER TABLE "WarehouseLocation" ADD COLUMN IF NOT EXISTS "pinCode" VARCHAR(20);

-- Global Supplier Master (Vendor table preserved for compatibility)
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "alternatePhone" VARCHAR(20);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "addressLine1" VARCHAR(250);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "addressLine2" VARCHAR(250);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "city" VARCHAR(100);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "district" VARCHAR(100);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "pinCode" VARCHAR(20);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "notes" TEXT;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "manpowerCategory" VARCHAR(100);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "skillTier" VARCHAR(40);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "workerType" VARCHAR(100);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "availableWorkforce" INTEGER;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "defaultDailyRate" DECIMAL(12,2);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "serviceLocation" VARCHAR(160);
CREATE INDEX IF NOT EXISTS "Vendor_isActive_vendorType_idx" ON "Vendor"("isActive", "vendorType");

-- Material Master GST Slab link & index
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "gstSlabId" TEXT;
CREATE INDEX IF NOT EXISTS "Material_isActive_projectId_idx" ON "Material"("isActive", "projectId");
ALTER TABLE "Material" DROP CONSTRAINT IF EXISTS "Material_gstSlabId_fkey";
ALTER TABLE "Material" ADD CONSTRAINT "Material_gstSlabId_fkey" FOREIGN KEY ("gstSlabId") REFERENCES "GstSlab"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Material-Supplier Mapping extended fields
ALTER TABLE "MaterialVendorMapping" ADD COLUMN IF NOT EXISTS "vendorMaterialCode" VARCHAR(60);
ALTER TABLE "MaterialVendorMapping" ADD COLUMN IF NOT EXISTS "minOrderQty" DECIMAL(15,3);

-- Procurement extensions (PR approvals, PO terms, GRN discrepancy & attachments)
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;
ALTER TABLE "PurchaseRequisition" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "paymentTerms" VARCHAR(120);
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "discrepancyNotes" TEXT;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "attachments" JSONB;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "poItemId" TEXT;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "shortageQty" DECIMAL(15,3) NOT NULL DEFAULT 0;

-- Stock Ledger supplier / reason / attachments
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "reasonCode" VARCHAR(60);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "attachments" JSONB;
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_vendorId_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Machinery rental fields & index
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "rentalRateUnit" VARCHAR(20) NOT NULL DEFAULT 'HOURLY';
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "dailyRate" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "rentalStartDate" DATE;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "rentalEndDate" DATE;
CREATE INDEX IF NOT EXISTS "Equipment_isActive_status_idx" ON "Equipment"("isActive", "status");

-- Manpower & Worker supplier linking
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "employmentType" VARCHAR(30) NOT NULL DEFAULT 'COMPANY';
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "skillTier" VARCHAR(40);
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Worker" DROP CONSTRAINT IF EXISTS "Worker_vendorId_fkey";
ALTER TABLE "Worker" ADD CONSTRAINT "Worker_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ManpowerLog" ADD COLUMN IF NOT EXISTS "workerId" TEXT;
ALTER TABLE "ManpowerLog" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "ManpowerLog" DROP CONSTRAINT IF EXISTS "ManpowerLog_workerId_fkey";
ALTER TABLE "ManpowerLog" ADD CONSTRAINT "ManpowerLog_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ManpowerLog" DROP CONSTRAINT IF EXISTS "ManpowerLog_vendorId_fkey";
ALTER TABLE "ManpowerLog" ADD CONSTRAINT "ManpowerLog_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Expenses material linking & GST breakdown
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "materialId" TEXT;
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "quantity" DECIMAL(15,3);
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "unit" VARCHAR(30);
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(15,2);
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5,2);
ALTER TABLE "ProjectExpense" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(15,2);
ALTER TABLE "ProjectExpense" DROP CONSTRAINT IF EXISTS "ProjectExpense_materialId_fkey";
ALTER TABLE "ProjectExpense" ADD CONSTRAINT "ProjectExpense_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;
