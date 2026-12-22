-- Universal BOQ Intelligence Engine (Additive, Backward-Compatible Migration)

DO $$ BEGIN
  CREATE TYPE "BoqVersionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'BASELINE_LOCKED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BoqPricingType" AS ENUM ('UNIT_RATE', 'LUMP_SUM', 'PERCENTAGE', 'PROVISIONAL_SUM', 'DAYWORK');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BoqImportStatus" AS ENUM ('SCANNED', 'MAPPED', 'VALIDATED', 'COMMITTED', 'FAILED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "CustomFieldDataType" AS ENUM ('TEXT', 'INTEGER', 'NUMBER', 'DATE', 'BOOLEAN');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "CustomFieldCategory" AS ENUM ('CLASSIFICATION', 'LOCATION', 'SPECIFICATION', 'DATE', 'QUANTITY', 'NUMERIC', 'REFERENCE', 'TEXT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "CustomFieldAnalyticsMode" AS ENUM ('NONE', 'FILTER', 'GROUP_BY', 'SUM_SAME_UNIT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Staging & Idempotent Import Batches
CREATE TABLE IF NOT EXISTS "BoqImportBatch" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "contractId" TEXT,
  "targetVersionId" TEXT,
  "fileName" VARCHAR(300) NOT NULL,
  "fileFormat" VARCHAR(16) NOT NULL,
  "fileSizeBytes" INTEGER NOT NULL,
  "fileHashSha256" VARCHAR(64) NOT NULL,
  "idempotencyKey" VARCHAR(120),
  "status" "BoqImportStatus" NOT NULL DEFAULT 'SCANNED',
  "scanSummary" JSONB NOT NULL,
  "mappingConfig" JSONB,
  "importReport" JSONB,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoqImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BoqImportBatch_idempotencyKey_key" ON "BoqImportBatch"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "BoqImportBatch_projectId_createdAt_idx" ON "BoqImportBatch"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "BoqImportBatch_projectId_fileHashSha256_idx" ON "BoqImportBatch"("projectId", "fileHashSha256");

-- Dynamic Custom Field Definitions
CREATE TABLE IF NOT EXISTS "BoqCustomFieldDef" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "contractId" TEXT,
  "fieldKey" VARCHAR(80) NOT NULL,
  "displayName" VARCHAR(150) NOT NULL,
  "sourceColumn" VARCHAR(150),
  "dataType" "CustomFieldDataType" NOT NULL DEFAULT 'TEXT',
  "category" "CustomFieldCategory" NOT NULL DEFAULT 'TEXT',
  "allowedAnalytics" "CustomFieldAnalyticsMode" NOT NULL DEFAULT 'NONE',
  "validationRules" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BoqCustomFieldDef_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BoqCustomFieldDef_projectId_fieldKey_key" ON "BoqCustomFieldDef"("projectId", "fieldKey");

-- Reusable Contractor Mapping Profiles
CREATE TABLE IF NOT EXISTS "BoqMappingProfile" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "headerFingerprint" VARCHAR(64) NOT NULL,
  "mappingConfig" JSONB NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BoqMappingProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BoqMappingProfile_projectId_headerFingerprint_key" ON "BoqMappingProfile"("projectId", "headerFingerprint");

-- Extend BoqVersion
ALTER TABLE "BoqVersion" ADD COLUMN IF NOT EXISTS "contractId" TEXT;
ALTER TABLE "BoqVersion" ADD COLUMN IF NOT EXISTS "status" "BoqVersionStatus" NOT NULL DEFAULT 'DRAFT';
ALTER TABLE "BoqVersion" ADD COLUMN IF NOT EXISTS "importBatchId" TEXT;
ALTER TABLE "BoqVersion" ADD COLUMN IF NOT EXISTS "supersedesVersionId" TEXT;

-- Backfill BoqVersion.status cleanly from existing boolean flags
UPDATE "BoqVersion"
SET "status" = CASE
  WHEN "isBaseline" = true THEN 'BASELINE_LOCKED'::"BoqVersionStatus"
  WHEN "isActive" = true THEN 'ACTIVE'::"BoqVersionStatus"
  ELSE 'SUPERSEDED'::"BoqVersionStatus"
END
WHERE "status" = 'DRAFT'::"BoqVersionStatus" AND ("isBaseline" = true OR "isActive" = true);

CREATE INDEX IF NOT EXISTS "BoqVersion_projectId_contractId_idx" ON "BoqVersion"("projectId", "contractId");

-- Extend BoqItem
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "lineageId" TEXT;
UPDATE "BoqItem" SET "lineageId" = gen_random_uuid()::text WHERE "lineageId" IS NULL;
ALTER TABLE "BoqItem" ALTER COLUMN "lineageId" SET NOT NULL;

ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "externalItemCode" VARCHAR(60);
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "pricingType" "BoqPricingType" NOT NULL DEFAULT 'UNIT_RATE';
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "suppliedAmount" DECIMAL(18, 2);
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "sourceSheet" VARCHAR(120);
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "sourceTableId" VARCHAR(60);
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "sourceRow" INTEGER;
ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "customAttributes" JSONB;

CREATE INDEX IF NOT EXISTS "BoqItem_projectId_lineageId_idx" ON "BoqItem"("projectId", "lineageId");

-- Foreign Keys (idempotent guards)
DO $$ BEGIN
  ALTER TABLE "BoqVersion" ADD CONSTRAINT "BoqVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "ProjectContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqVersion" ADD CONSTRAINT "BoqVersion_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "BoqImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqVersion" ADD CONSTRAINT "BoqVersion_supersedesVersionId_fkey" FOREIGN KEY ("supersedesVersionId") REFERENCES "BoqVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqImportBatch" ADD CONSTRAINT "BoqImportBatch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqImportBatch" ADD CONSTRAINT "BoqImportBatch_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "ProjectContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqImportBatch" ADD CONSTRAINT "BoqImportBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqCustomFieldDef" ADD CONSTRAINT "BoqCustomFieldDef_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqCustomFieldDef" ADD CONSTRAINT "BoqCustomFieldDef_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "ProjectContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BoqMappingProfile" ADD CONSTRAINT "BoqMappingProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
