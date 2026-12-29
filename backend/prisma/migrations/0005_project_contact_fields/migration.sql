-- Migration 0005: Add Contract Number, Project Lead, Contact Mobile & Contact Email to Project
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "contractNumber" VARCHAR(100);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "projectLead" VARCHAR(150);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "contactMobile" VARCHAR(30);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "contactEmail" VARCHAR(150);

-- Backfill contractNumber from legacy workOrderNumber where missing
UPDATE "Project"
SET "contractNumber" = "workOrderNumber"
WHERE "contractNumber" IS NULL AND "workOrderNumber" IS NOT NULL;
