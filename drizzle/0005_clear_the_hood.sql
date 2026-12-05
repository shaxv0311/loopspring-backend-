CREATE TABLE "project_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"shop_id" uuid,
	"transaction_date" date NOT NULL,
	"transaction_type" varchar(40) DEFAULT 'Payment' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"payment_mode" varchar(40) DEFAULT 'Bank Transfer' NOT NULL,
	"reference_number" varchar(120) DEFAULT '' NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "sales_person_type" varchar(32) DEFAULT 'SALES_MANAGER' NOT NULL;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "sales_person_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "sales_person_name" varchar(160);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "project_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "paid_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_transactions" ADD CONSTRAINT "project_transactions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_transactions" ADD CONSTRAINT "project_transactions_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_transactions" ADD CONSTRAINT "project_transactions_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_project_tx_project_date" ON "project_transactions" USING btree ("project_id","transaction_date");--> statement-breakpoint
CREATE INDEX "idx_project_tx_shop" ON "project_transactions" USING btree ("shop_id");--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "shops_sales_person_employee_id_employees_id_fk" FOREIGN KEY ("sales_person_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;