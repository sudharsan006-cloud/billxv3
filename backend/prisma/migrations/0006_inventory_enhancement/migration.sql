-- Migration 0004: Inventory Management Enhancement (Master Data, Multi-Warehouse, GST/Snapshots, Machinery Lifecycle & Storekeeper Role)

ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'STOREKEEPER';

-- Master Data Tables
CREATE TABLE IF NOT EXISTS "UnitOfMeasurement" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "nameTa" VARCHAR(100),
    "category" VARCHAR(60) NOT NULL DEFAULT 'GENERAL',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UnitOfMeasurement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "UnitOfMeasurement_code_key" ON "UnitOfMeasurement"("code");

CREATE TABLE IF NOT EXISTS "MaterialCategory" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "nameTa" VARCHAR(100),
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MaterialCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MaterialCategory_code_key" ON "MaterialCategory"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "MaterialCategory_name_key" ON "MaterialCategory"("name");

CREATE TABLE IF NOT EXISTS "GstSlab" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "hsnSacCode" VARCHAR(20),
    "gstPct" DECIMAL(5,2) NOT NULL,
    "cgstPct" DECIMAL(5,2) NOT NULL,
    "sgstPct" DECIMAL(5,2) NOT NULL,
    "igstPct" DECIMAL(5,2) NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GstSlab_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GstSlab_name_key" ON "GstSlab"("name");

CREATE TABLE IF NOT EXISTS "WarehouseLocation" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "nameTa" VARCHAR(160),
    "locationType" VARCHAR(30) NOT NULL DEFAULT 'CENTRAL',
    "address" TEXT,
    "city" VARCHAR(100),
    "state" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WarehouseLocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WarehouseLocation_code_key" ON "WarehouseLocation"("code");
CREATE INDEX IF NOT EXISTS "WarehouseLocation_projectId_isActive_idx" ON "WarehouseLocation"("projectId", "isActive");
ALTER TABLE "WarehouseLocation" DROP CONSTRAINT IF EXISTS "WarehouseLocation_projectId_fkey";
ALTER TABLE "WarehouseLocation" ADD CONSTRAINT "WarehouseLocation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Vendor Extensions
ALTER TABLE "Vendor" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "vendorCode" VARCHAR(50);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "state" VARCHAR(100);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "stateCode" VARCHAR(10);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "vendorType" VARCHAR(60);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "paymentTerms" VARCHAR(120);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "Vendor_name_idx" ON "Vendor"("name");

-- Material Extensions
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "aliases" VARCHAR(300);
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "defaultGstRate" DECIMAL(5,2) NOT NULL DEFAULT 18;
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "hsnCode" VARCHAR(20);
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "defaultWarehouseId" TEXT;
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "Material_name_idx" ON "Material"("name");
ALTER TABLE "Material" DROP CONSTRAINT IF EXISTS "Material_defaultWarehouseId_fkey";
ALTER TABLE "Material" ADD CONSTRAINT "Material_defaultWarehouseId_fkey" FOREIGN KEY ("defaultWarehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Material" DROP CONSTRAINT IF EXISTS "Material_createdById_fkey";
ALTER TABLE "Material" ADD CONSTRAINT "Material_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Material-Vendor Mapping
CREATE TABLE IF NOT EXISTS "MaterialVendorMapping" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "preferredRate" DECIMAL(15,2),
    "leadTimeDays" INTEGER,
    "isPreferred" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MaterialVendorMapping_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MaterialVendorMapping_materialId_vendorId_key" ON "MaterialVendorMapping"("materialId", "vendorId");
CREATE INDEX IF NOT EXISTS "MaterialVendorMapping_vendorId_idx" ON "MaterialVendorMapping"("vendorId");
ALTER TABLE "MaterialVendorMapping" DROP CONSTRAINT IF EXISTS "MaterialVendorMapping_materialId_fkey";
ALTER TABLE "MaterialVendorMapping" ADD CONSTRAINT "MaterialVendorMapping_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialVendorMapping" DROP CONSTRAINT IF EXISTS "MaterialVendorMapping_vendorId_fkey";
ALTER TABLE "MaterialVendorMapping" ADD CONSTRAINT "MaterialVendorMapping_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PurchaseOrder & Grn Extensions
ALTER TABLE "PurchaseOrder" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "taxMode" "TaxMode" NOT NULL DEFAULT 'INTRA_STATE';
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "remarks" TEXT;
CREATE INDEX IF NOT EXISTS "PurchaseOrder_poNumber_idx" ON "PurchaseOrder"("poNumber");
ALTER TABLE "PurchaseOrder" DROP CONSTRAINT IF EXISTS "PurchaseOrder_warehouseId_fkey";
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "itemCodeSnapshot" VARCHAR(60);
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "descriptionSnapshot" TEXT;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "unitSnapshot" VARCHAR(30);
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "GoodsReceiptNote" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "receiptType" VARCHAR(40) NOT NULL DEFAULT 'PROJECT_DIRECT';
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "invoiceNumber" VARCHAR(80);
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "invoiceDate" DATE;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "taxMode" "TaxMode" NOT NULL DEFAULT 'INTRA_STATE';
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GoodsReceiptNote" ADD COLUMN IF NOT EXISTS "status" VARCHAR(30) NOT NULL DEFAULT 'POSTED';
CREATE INDEX IF NOT EXISTS "GoodsReceiptNote_grnNumber_idx" ON "GoodsReceiptNote"("grnNumber");
ALTER TABLE "GoodsReceiptNote" DROP CONSTRAINT IF EXISTS "GoodsReceiptNote_warehouseId_fkey";
ALTER TABLE "GoodsReceiptNote" ADD CONSTRAINT "GoodsReceiptNote_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "itemCodeSnapshot" VARCHAR(60);
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "descriptionSnapshot" TEXT;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "unitSnapshot" VARCHAR(30);
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "GrnItem" ADD COLUMN IF NOT EXISTS "batchNo" VARCHAR(80);

-- Stock Ledger Snapshots, Multi-Warehouse & DSR Link
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "destinationWarehouseId" TEXT;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "reportId" TEXT;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "voucherNumber" VARCHAR(60);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "invoiceNumber" VARCHAR(80);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "materialCodeSnapshot" VARCHAR(60);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "materialNameSnapshot" VARCHAR(200);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "unitSnapshot" VARCHAR(30);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "condition" VARCHAR(40);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "recipientName" VARCHAR(150);
ALTER TABLE "MaterialStockLedger" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
CREATE INDEX IF NOT EXISTS "MaterialStockLedger_warehouseId_materialId_occurredAt_idx" ON "MaterialStockLedger"("warehouseId", "materialId", "occurredAt");
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_warehouseId_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_destinationWarehouseId_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_destinationWarehouseId_fkey" FOREIGN KEY ("destinationWarehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_reportId_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "DailySiteReport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaterialStockLedger" DROP CONSTRAINT IF EXISTS "MaterialStockLedger_approvedById_fkey";
ALTER TABLE "MaterialStockLedger" ADD CONSTRAINT "MaterialStockLedger_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Machinery / Equipment Extensions
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "currentWarehouseId" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "category" VARCHAR(80);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "brand" VARCHAR(100);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "registrationNumber" VARCHAR(60);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "serialNumber" VARCHAR(80);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "purchaseDate" DATE;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "purchaseValue" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 18;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "meterType" VARCHAR(20) NOT NULL DEFAULT 'HOURS';
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "warrantyExpiry" DATE;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "insuranceExpiry" DATE;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "documents" JSONB;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "remarks" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Equipment" DROP CONSTRAINT IF EXISTS "Equipment_currentWarehouseId_fkey";
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_currentWarehouseId_fkey" FOREIGN KEY ("currentWarehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Equipment" DROP CONSTRAINT IF EXISTS "Equipment_vendorId_fkey";
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "sourceWarehouseId" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "allocationNumber" VARCHAR(60);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "expectedReturnDate" DATE;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "returnDate" DATE;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "startMeterReading" DECIMAL(10,2);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "endMeterReading" DECIMAL(10,2);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "returnCondition" VARCHAR(60);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "damaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "issuedById" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "receivedByName" VARCHAR(150);
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "remarks" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "EquipmentAssignment" DROP CONSTRAINT IF EXISTS "EquipmentAssignment_sourceWarehouseId_fkey";
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_sourceWarehouseId_fkey" FOREIGN KEY ("sourceWarehouseId") REFERENCES "WarehouseLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EquipmentAssignment" DROP CONSTRAINT IF EXISTS "EquipmentAssignment_issuedById_fkey";
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EquipmentMaintenance" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "downtimeHours" DECIMAL(8,2) NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "status" VARCHAR(30) NOT NULL DEFAULT 'COMPLETED';
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "partsUsedNotes" TEXT;
CREATE INDEX IF NOT EXISTS "EquipmentMaintenance_equipmentId_serviceDate_idx" ON "EquipmentMaintenance"("equipmentId", "serviceDate");
