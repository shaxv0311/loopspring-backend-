ALTER TABLE "company_details"
  ADD COLUMN IF NOT EXISTS "company_email" varchar(254) DEFAULT '' NOT NULL;
ALTER TABLE "company_details_versions"
  ADD COLUMN IF NOT EXISTS "company_email" varchar(254) DEFAULT '' NOT NULL;
ALTER TABLE "quotations"
  ADD COLUMN IF NOT EXISTS "salesperson_name" varchar(160),
  ADD COLUMN IF NOT EXISTS "salesperson_phone" varchar(32),
  ADD COLUMN IF NOT EXISTS "project_name" varchar(200),
  ADD COLUMN IF NOT EXISTS "project_amount" numeric(12, 2) DEFAULT 0.00 NOT NULL,
  ADD COLUMN IF NOT EXISTS "project_timeline" varchar(100);

ALTER TABLE "company_details"
  ALTER COLUMN "company_name" SET DEFAULT 'LoopSpring Technologies & Consultancy Pvt Ltd',
  ALTER COLUMN "company_email" SET DEFAULT 'loopspring2@gmail.com',
  ALTER COLUMN "company_phone" SET DEFAULT '+91 7708064355';

INSERT INTO "company_details" (
  "id", "company_name", "company_email", "company_phone", "company_address",
  "bank_name", "account_holder_name", "account_number", "ifsc_code", "branch_name", "upi_qr_data_url"
)
VALUES (1, 'LoopSpring Technologies & Consultancy Pvt Ltd', 'loopspring2@gmail.com', '+91 7708064355', '', '', '', '', '', '', NULL)
ON CONFLICT ("id") DO NOTHING;

UPDATE "company_details"
SET "company_name" = 'LoopSpring Technologies & Consultancy Pvt Ltd',
    "company_email" = 'loopspring2@gmail.com',
    "company_phone" = '+91 7708064355',
    "updated_at" = now()
WHERE "id" = 1
  AND COALESCE("company_name", '') = ''
  AND COALESCE("company_email", '') = ''
  AND COALESCE("company_phone", '') = ''
  AND COALESCE("company_address", '') = ''
  AND COALESCE("bank_name", '') = ''
  AND COALESCE("account_holder_name", '') = ''
  AND COALESCE("account_number", '') = ''
  AND COALESCE("ifsc_code", '') = ''
  AND "upi_qr_data_url" IS NULL;

INSERT INTO "company_details_versions" (
  "company_name", "company_email", "company_address", "company_phone", "bank_name",
  "account_holder_name", "account_number", "ifsc_code", "branch_name", "upi_qr_data_url"
)
SELECT current."company_name", current."company_email", current."company_address", current."company_phone",
       current."bank_name", current."account_holder_name", current."account_number", current."ifsc_code",
       current."branch_name", current."upi_qr_data_url"
FROM "company_details" AS current
WHERE current."id" = 1
  AND NOT EXISTS (
    SELECT 1 FROM "company_details_versions" AS version
    WHERE version."id" = current."version_id"
      AND version."company_name" = current."company_name"
      AND version."company_email" = current."company_email"
      AND version."company_address" = current."company_address"
      AND version."company_phone" = current."company_phone"
      AND version."bank_name" = current."bank_name"
      AND version."account_holder_name" = current."account_holder_name"
      AND version."account_number" = current."account_number"
      AND version."ifsc_code" = current."ifsc_code"
      AND version."branch_name" = current."branch_name"
      AND version."upi_qr_data_url" IS NOT DISTINCT FROM current."upi_qr_data_url"
  );

UPDATE "company_details" AS current
SET "version_id" = (
  SELECT version."id" FROM "company_details_versions" AS version
  WHERE version."company_name" = current."company_name"
    AND version."company_email" = current."company_email"
    AND version."company_address" = current."company_address"
    AND version."company_phone" = current."company_phone"
    AND version."bank_name" = current."bank_name"
    AND version."account_holder_name" = current."account_holder_name"
    AND version."account_number" = current."account_number"
    AND version."ifsc_code" = current."ifsc_code"
    AND version."branch_name" = current."branch_name"
    AND version."upi_qr_data_url" IS NOT DISTINCT FROM current."upi_qr_data_url"
  ORDER BY version."created_at" DESC
  LIMIT 1
)
WHERE current."id" = 1;

UPDATE "quotations" SET "project_amount" = "quoted_amount";
UPDATE "quotations" AS quotation
SET "project_name" = shop."project_name"
FROM "shops" AS shop
WHERE quotation."shop_id" = shop."id" AND quotation."project_name" IS NULL;
