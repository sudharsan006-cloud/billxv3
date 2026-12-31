-- Migration 0010: Investor Address Detail Master Enhancement & Compliance Attachments

DO $$ BEGIN
  CREATE TYPE "InvestorDocumentType" AS ENUM (
    'COMPANY_PROSPECTUS',
    'MOA',
    'AOA',
    'COMPANY_REGISTRATION'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "tenantOrganizationId" TEXT;
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "organizationName" VARCHAR(150);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "contactPerson" VARCHAR(100);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "mobileNumber" VARCHAR(20);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "emailAddress" VARCHAR(120);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "gstNumber" VARCHAR(15);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "addressLine1" VARCHAR(250);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "addressLine2City" VARCHAR(250);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "state" VARCHAR(100);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "country" VARCHAR(80) DEFAULT 'India';
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "tdsApplicable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "tdsPercentage" DECIMAL(5, 2);
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "comments" TEXT;
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "updatedById" TEXT;
ALTER TABLE "Investor" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS "Investor_tenantOrganizationId_status_idx"
  ON "Investor"("tenantOrganizationId", "status");
CREATE INDEX IF NOT EXISTS "Investor_tenantOrganizationId_panNumber_idx"
  ON "Investor"("tenantOrganizationId", "panNumber");
CREATE INDEX IF NOT EXISTS "Investor_investorType_idx"
  ON "Investor"("investorType");
CREATE INDEX IF NOT EXISTS "Investor_country_state_idx"
  ON "Investor"("country", "state");

DO $$ BEGIN
  ALTER TABLE "Investor" ADD CONSTRAINT "Investor_tenantOrganizationId_fkey"
    FOREIGN KEY ("tenantOrganizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Investor" ADD CONSTRAINT "Investor_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Investor" ADD CONSTRAINT "Investor_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "InvestorAttachment" (
  "id" TEXT NOT NULL,
  "investorId" TEXT NOT NULL,
  "documentType" "InvestorDocumentType" NOT NULL,
  "fileName" VARCHAR(260) NOT NULL,
  "mimeType" VARCHAR(120) NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "storageKey" VARCHAR(500) NOT NULL,
  "uploadedById" TEXT,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InvestorAttachment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "InvestorAttachment_investorId_idx"
  ON "InvestorAttachment"("investorId");

DO $$ BEGIN
  ALTER TABLE "InvestorAttachment" ADD CONSTRAINT "InvestorAttachment_investorId_fkey"
    FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "InvestorAttachment" ADD CONSTRAINT "InvestorAttachment_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
