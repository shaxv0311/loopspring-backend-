CREATE TABLE "salary_previous_balance_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"salary_record_id" uuid NOT NULL,
	"action_type" varchar(16) NOT NULL,
	"previous_balance" numeric(12, 2) NOT NULL,
	"previous_adjusted_amount" numeric(12, 2) NOT NULL,
	"adjustment_amount" numeric(12, 2) NOT NULL,
	"updated_adjusted_amount" numeric(12, 2) NOT NULL,
	"updated_balance" numeric(12, 2) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "salary_payments" ADD COLUMN "action_type" varchar(16) DEFAULT 'ADD' NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD COLUMN "previous_amount" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD COLUMN "updated_amount" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_records" ADD COLUMN "previous_opening_balance" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_records" ADD COLUMN "previous_paid_amount" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_previous_balance_transactions" ADD CONSTRAINT "salary_previous_balance_transactions_salary_record_id_salary_records_id_fk" FOREIGN KEY ("salary_record_id") REFERENCES "public"."salary_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_previous_balance_transactions" ADD CONSTRAINT "salary_previous_balance_transactions_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_salary_prev_tx_record_id" ON "salary_previous_balance_transactions" USING btree ("salary_record_id");