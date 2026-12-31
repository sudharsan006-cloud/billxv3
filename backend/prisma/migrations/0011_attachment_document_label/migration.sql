-- Migration 0011: Support optional manual Document Label on Investor & Organization attachments

ALTER TABLE "InvestorAttachment" ADD COLUMN IF NOT EXISTS "documentLabel" VARCHAR(150);
ALTER TABLE "OrganizationAddressAttachment" ADD COLUMN IF NOT EXISTS "documentLabel" VARCHAR(150);
