-- Migration 0009: Organization Address Detail Master, Compliance Attachments & Business Party Links

DO $$ BEGIN
  CREATE TYPE "BusinessPartyType" AS ENUM (
    'MAIN_CONTRACTOR',
    'SUB_CONTRACTOR',
    'OWNER',
    'CONSULTANT',
    'CUSTOMER',
    'SUPPLIER'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BusinessPartyStatus" AS ENUM ('ACTIVE', 'INACTIVE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "OrganizationDocumentType" AS ENUM (
    'COMPANY_PROSPECTUS',
    'MOA',
    'AOA',
    'COMPANY_REGISTRATION',
    'PAN_CARD',
    'GST_CERTIFICATE',
    'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "OrganizationAddressDetail" (
  "id" TEXT NOT NULL,
  "tenantOrganizationId" TEXT NOT NULL,
  "organizationName" VARCHAR(150) NOT NULL,
  "organizationType" "BusinessPartyType" NOT NULL,
  "panNumber" VARCHAR(10) NOT NULL,
  "gstNumber" VARCHAR(15),
  "contactPerson" VARCHAR(100) NOT NULL,
  "mobileNumber" VARCHAR(20) NOT NULL,
  "email" VARCHAR(120) NOT NULL,
  "addressLine1" VARCHAR(250) NOT NULL,
  "addressLine2" VARCHAR(250),
  "city" VARCHAR(100) NOT NULL,
  "pincode" VARCHAR(10) NOT NULL,
  "stateCode" VARCHAR(10) NOT NULL,
  "isRetention" BOOLEAN NOT NULL DEFAULT false,
  "retentionPct" DECIMAL(5, 2),
  "isTds" BOOLEAN NOT NULL DEFAULT false,
  "tdsPct" DECIMAL(5, 2),
  "comments" TEXT,
  "status" "BusinessPartyStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationAddressDetail_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationAddressDetail_tenant_pan_type_key"
  ON "OrganizationAddressDetail"("tenantOrganizationId", "panNumber", "organizationType");
CREATE INDEX IF NOT EXISTS "OrganizationAddressDetail_tenant_status_type_idx"
  ON "OrganizationAddressDetail"("tenantOrganizationId", "status", "organizationType");
CREATE INDEX IF NOT EXISTS "OrganizationAddressDetail_tenant_stateCode_idx"
  ON "OrganizationAddressDetail"("tenantOrganizationId", "stateCode");
CREATE INDEX IF NOT EXISTS "OrganizationAddressDetail_tenant_panNumber_idx"
  ON "OrganizationAddressDetail"("tenantOrganizationId", "panNumber");
CREATE INDEX IF NOT EXISTS "OrganizationAddressDetail_organizationName_idx"
  ON "OrganizationAddressDetail"("organizationName");

DO $$ BEGIN
  ALTER TABLE "OrganizationAddressDetail" ADD CONSTRAINT "OrganizationAddressDetail_tenantOrganizationId_fkey"
    FOREIGN KEY ("tenantOrganizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "OrganizationAddressDetail" ADD CONSTRAINT "OrganizationAddressDetail_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "OrganizationAddressDetail" ADD CONSTRAINT "OrganizationAddressDetail_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "OrganizationAddressAttachment" (
  "id" TEXT NOT NULL,
  "organizationAddressDetailId" TEXT NOT NULL,
  "documentType" "OrganizationDocumentType" NOT NULL,
  "fileName" VARCHAR(260) NOT NULL,
  "mimeType" VARCHAR(120) NOT NULL,
  "fileSizeBytes" INTEGER NOT NULL,
  "storageKey" VARCHAR(500) NOT NULL,
  "uploadedById" TEXT,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationAddressAttachment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "OrganizationAddressAttachment_organizationAddressDetailId_idx"
  ON "OrganizationAddressAttachment"("organizationAddressDetailId");

DO $$ BEGIN
  ALTER TABLE "OrganizationAddressAttachment" ADD CONSTRAINT "OrganizationAddressAttachment_detail_fkey"
    FOREIGN KEY ("organizationAddressDetailId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "OrganizationAddressAttachment" ADD CONSTRAINT "OrganizationAddressAttachment_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Backward-compatible nullable relationships to existing BillX entities
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "customerOrgAddressId" TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "ownerOrgAddressId" TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "contractorOrgAddressId" TEXT;
CREATE INDEX IF NOT EXISTS "Project_customerOrgAddressId_idx" ON "Project"("customerOrgAddressId");
CREATE INDEX IF NOT EXISTS "Project_ownerOrgAddressId_idx" ON "Project"("ownerOrgAddressId");
CREATE INDEX IF NOT EXISTS "Project_contractorOrgAddressId_idx" ON "Project"("contractorOrgAddressId");

DO $$ BEGIN
  ALTER TABLE "Project" ADD CONSTRAINT "Project_customerOrgAddressId_fkey"
    FOREIGN KEY ("customerOrgAddressId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerOrgAddressId_fkey"
    FOREIGN KEY ("ownerOrgAddressId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Project" ADD CONSTRAINT "Project_contractorOrgAddressId_fkey"
    FOREIGN KEY ("contractorOrgAddressId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "ProjectContract" ADD COLUMN IF NOT EXISTS "partyAddressId" TEXT;
CREATE INDEX IF NOT EXISTS "ProjectContract_partyAddressId_idx" ON "ProjectContract"("partyAddressId");
DO $$ BEGIN
  ALTER TABLE "ProjectContract" ADD CONSTRAINT "ProjectContract_partyAddressId_fkey"
    FOREIGN KEY ("partyAddressId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "RaBill" ADD COLUMN IF NOT EXISTS "customerOrgAddressId" TEXT;
CREATE INDEX IF NOT EXISTS "RaBill_customerOrgAddressId_idx" ON "RaBill"("customerOrgAddressId");
DO $$ BEGIN
  ALTER TABLE "RaBill" ADD CONSTRAINT "RaBill_customerOrgAddressId_fkey"
    FOREIGN KEY ("customerOrgAddressId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "organizationAddressDetailId" TEXT;
CREATE INDEX IF NOT EXISTS "Vendor_organizationAddressDetailId_idx" ON "Vendor"("organizationAddressDetailId");
DO $$ BEGIN
  ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_organizationAddressDetailId_fkey"
    FOREIGN KEY ("organizationAddressDetailId") REFERENCES "OrganizationAddressDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
