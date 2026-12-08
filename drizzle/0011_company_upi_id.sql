ALTER TABLE "company_details"
  ADD COLUMN IF NOT EXISTS "upi_id" varchar(256);

ALTER TABLE "company_details_versions"
  ADD COLUMN IF NOT EXISTS "upi_id" varchar(256);
