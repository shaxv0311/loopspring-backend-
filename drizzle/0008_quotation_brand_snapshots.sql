CREATE TABLE IF NOT EXISTS "company_details_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_name" varchar(200) NOT NULL,
  "company_address" text NOT NULL,
  "company_phone" varchar(32) NOT NULL,
  "bank_name" varchar(160) NOT NULL,
  "account_holder_name" varchar(160) NOT NULL,
  "account_number" varchar(64) NOT NULL,
  "ifsc_code" varchar(32) NOT NULL,
  "branch_name" varchar(160) NOT NULL,
  "upi_qr_data_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "company_details" ADD COLUMN IF NOT EXISTS "version_id" uuid;
ALTER TABLE "quotations"
  ADD COLUMN IF NOT EXISTS "client_email" varchar(254),
  ADD COLUMN IF NOT EXISTS "client_address" text,
  ADD COLUMN IF NOT EXISTS "company_details_version_id" uuid;

DO $$ BEGIN
  ALTER TABLE "company_details" ADD CONSTRAINT "company_details_version_id_company_details_versions_id_fk"
    FOREIGN KEY ("version_id") REFERENCES "company_details_versions"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "quotations" ADD CONSTRAINT "quotations_company_details_version_id_company_details_versions_id_fk"
    FOREIGN KEY ("company_details_version_id") REFERENCES "company_details_versions"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

INSERT INTO "company_details_versions" (
  "company_name", "company_address", "company_phone", "bank_name",
  "account_holder_name", "account_number", "ifsc_code", "branch_name", "upi_qr_data_url"
)
SELECT "company_name", "company_address", "company_phone", "bank_name",
       "account_holder_name", "account_number", "ifsc_code", "branch_name", "upi_qr_data_url"
FROM "company_details"
WHERE "id" = 1 AND "version_id" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "company_details_versions");

UPDATE "company_details"
SET "version_id" = (SELECT "id" FROM "company_details_versions" ORDER BY "created_at" DESC LIMIT 1)
WHERE "id" = 1 AND "version_id" IS NULL;

UPDATE "quotations"
SET "company_details_version_id" = (SELECT "version_id" FROM "company_details" WHERE "id" = 1)
WHERE "company_details_version_id" IS NULL
  AND EXISTS (SELECT 1 FROM "company_details" WHERE "id" = 1 AND "version_id" IS NOT NULL);
