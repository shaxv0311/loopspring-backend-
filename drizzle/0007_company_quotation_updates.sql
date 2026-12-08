CREATE TABLE "company_details" (
  "id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
  "company_name" varchar(200) DEFAULT '' NOT NULL,
  "company_address" text DEFAULT '' NOT NULL,
  "company_phone" varchar(32) DEFAULT '' NOT NULL,
  "bank_name" varchar(160) DEFAULT '' NOT NULL,
  "account_holder_name" varchar(160) DEFAULT '' NOT NULL,
  "account_number" varchar(64) DEFAULT '' NOT NULL,
  "ifsc_code" varchar(32) DEFAULT '' NOT NULL,
  "branch_name" varchar(160) DEFAULT '' NOT NULL,
  "upi_qr_data_url" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "company_details_singleton_id" CHECK ("id" = 1)
);

ALTER TABLE "quotations"
  ADD COLUMN "valid_until" date,
  ADD COLUMN "description_points" jsonb DEFAULT '[]'::jsonb NOT NULL;

UPDATE "quotations"
SET "valid_until" = "issued_date" + "validity_days",
    "description_points" = CASE
      WHEN jsonb_typeof("items") = 'array' AND jsonb_array_length("items") > 0 THEN
        jsonb_build_array(jsonb_build_object('description', "project_description")) ||
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'description', item->>'description',
            'amount', COALESCE((item->>'total')::numeric,
                               ((item->>'quantity')::numeric * (item->>'unitPrice')::numeric))
          ) ORDER BY item_order)
          FROM jsonb_array_elements("items") WITH ORDINALITY AS old_items(item, item_order)
        ), '[]'::jsonb)
      ELSE jsonb_build_array(jsonb_build_object(
        'description', "project_description",
        'amount', "quoted_amount"::numeric
      ))
    END
WHERE "valid_until" IS NULL;

ALTER TABLE "quotations" ALTER COLUMN "valid_until" SET NOT NULL;
