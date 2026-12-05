CREATE TYPE "public"."password_reset_status" AS ENUM('PENDING', 'RESOLVED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('ADMIN', 'SALES_MANAGER', 'SALES_EXECUTIVE', 'DEVELOPER');--> statement-breakpoint
CREATE TYPE "public"."attendance_source" AS ENUM('ADMIN_MANUAL', 'LEAVE_SYNC');--> statement-breakpoint
CREATE TYPE "public"."attendance_status" AS ENUM('Present', 'Absent');--> statement-breakpoint
CREATE TYPE "public"."leave_status" AS ENUM('ACTIVE', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."salary_status" AS ENUM('Paid', 'Unpaid', 'Partial');--> statement-breakpoint
CREATE TYPE "public"."assignment_status" AS ENUM('Pending', 'Visited', 'Carried Over');--> statement-breakpoint
CREATE TYPE "public"."exec_shop_review_status" AS ENUM('Pending', 'Move to main list', 'On Development', 'Completed', 'Already in my list');--> statement-breakpoint
CREATE TYPE "public"."shop_status" AS ENUM('Not Discussed', 'Discussed', 'Open', 'In Future', 'Not Interested', 'On Development', 'Completed', 'Lost', 'Closed', 'Already Exists');--> statement-breakpoint
CREATE TYPE "public"."project_section" AS ENUM('Frontend', 'Backend', 'Designing', 'Testing');--> statement-breakpoint
CREATE TYPE "public"."project_source" AS ENUM('ADMIN', 'SALES_MANAGER');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('On Hold', 'On Development', 'Completed', 'Cancelled');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('Public', 'In Process', 'Completed');--> statement-breakpoint
CREATE TYPE "public"."audit_module" AS ENUM('OFFICE', 'SALES', 'PROJECTS', 'SYSTEM');--> statement-breakpoint
CREATE TABLE "password_reset_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requested_email" varchar(255) NOT NULL,
	"user_id" uuid,
	"status" "password_reset_status" DEFAULT 'PENDING' NOT NULL,
	"resolution_note" text,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"device_info" varchar(255) DEFAULT 'Web Client' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_code" varchar(32) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"theme_pref" varchar(16) DEFAULT 'light' NOT NULL,
	"notifications_enabled" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_employee_code_unique" UNIQUE("employee_code"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "attendance_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"office_in_time" varchar(16),
	"office_out_time" varchar(16),
	"status" "attendance_status" NOT NULL,
	"source" "attendance_source" DEFAULT 'ADMIN_MANUAL' NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"full_name" varchar(160) NOT NULL,
	"gender" varchar(32) DEFAULT 'Other' NOT NULL,
	"dob" date,
	"phone" varchar(32) NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"joined_date" date NOT NULL,
	"base_salary" numeric(12, 2),
	"territory" varchar(160),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_date" date NOT NULL,
	"submitted_date" date NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"status" "leave_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"salary_record_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" integer NOT NULL,
	"year" integer NOT NULL,
	"base_salary" numeric(12, 2) NOT NULL,
	"paid_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"current_month_balance" numeric(12, 2) NOT NULL,
	"previous_balance" numeric(12, 2) DEFAULT '0' NOT NULL,
	"status" "salary_status" DEFAULT 'Unpaid' NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"executive_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_date" date NOT NULL,
	"original_assigned_date" date NOT NULL,
	"status" "assignment_status" DEFAULT 'Pending' NOT NULL,
	"is_carried_over" boolean DEFAULT false NOT NULL,
	"visited_at" timestamp with time zone,
	"visit_remark" text,
	"status_updated_to" "shop_status",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "executive_added_shops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_name" varchar(200) NOT NULL,
	"project_name" varchar(200) NOT NULL,
	"spoken_to" varchar(160) DEFAULT '' NOT NULL,
	"contact_number" varchar(32) NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"initial_remark" text DEFAULT '' NOT NULL,
	"added_by" uuid NOT NULL,
	"added_date" date NOT NULL,
	"review_status" "exec_shop_review_status" DEFAULT 'Pending' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"linked_shop_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_number" varchar(32) NOT NULL,
	"shop_id" uuid,
	"client_name" varchar(200) NOT NULL,
	"client_contact" varchar(200) NOT NULL,
	"project_description" text NOT NULL,
	"quoted_amount" numeric(12, 2) NOT NULL,
	"working_days" integer NOT NULL,
	"validity_days" integer DEFAULT 15 NOT NULL,
	"issued_date" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotations_quotation_number_unique" UNIQUE("quotation_number")
);
--> statement-breakpoint
CREATE TABLE "shop_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"from_status" "shop_status",
	"to_status" "shop_status" NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_name" varchar(200) NOT NULL,
	"project_name" varchar(200) NOT NULL,
	"spoken_to" varchar(160) NOT NULL,
	"contact_number" varchar(32) NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"status" "shop_status" DEFAULT 'Not Discussed' NOT NULL,
	"follow_up_required" boolean DEFAULT false NOT NULL,
	"follow_up_date" date,
	"last_enquired_date" date,
	"client_remark" text DEFAULT '' NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_developers" (
	"project_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_developers_project_id_employee_id_pk" PRIMARY KEY("project_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "project_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"section" "project_section" NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" "task_status" DEFAULT 'Public' NOT NULL,
	"assigned_to" uuid,
	"assigned_at" timestamp with time zone,
	"completed_by" uuid,
	"completed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"client_name" varchar(200) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source" "project_source" DEFAULT 'ADMIN' NOT NULL,
	"source_shop_id" uuid,
	"status" "project_status" DEFAULT 'On Hold' NOT NULL,
	"start_date" date,
	"estimated_end_date" date,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"module" "audit_module" NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" varchar(64) NOT NULL,
	"description" text NOT NULL,
	"status_label" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "password_reset_requests" ADD CONSTRAINT "password_reset_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_requests" ADD CONSTRAINT "password_reset_requests_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_salary_record_id_salary_records_id_fk" FOREIGN KEY ("salary_record_id") REFERENCES "public"."salary_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_assignments" ADD CONSTRAINT "daily_assignments_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_assignments" ADD CONSTRAINT "daily_assignments_executive_id_employees_id_fk" FOREIGN KEY ("executive_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_assignments" ADD CONSTRAINT "daily_assignments_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executive_added_shops" ADD CONSTRAINT "executive_added_shops_added_by_employees_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executive_added_shops" ADD CONSTRAINT "executive_added_shops_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executive_added_shops" ADD CONSTRAINT "executive_added_shops_linked_shop_id_shops_id_fk" FOREIGN KEY ("linked_shop_id") REFERENCES "public"."shops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_status_history" ADD CONSTRAINT "shop_status_history_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_status_history" ADD CONSTRAINT "shop_status_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "shops_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_developers" ADD CONSTRAINT "project_developers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_developers" ADD CONSTRAINT "project_developers_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_developers" ADD CONSTRAINT "project_developers_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_assigned_to_employees_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_completed_by_employees_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_source_shop_id_shops_id_fk" FOREIGN KEY ("source_shop_id") REFERENCES "public"."shops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pw_reset_status" ON "password_reset_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_pw_reset_email" ON "password_reset_requests" USING btree ("requested_email");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_users_role" ON "users" USING btree ("role");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_attendance_emp_date" ON "attendance_logs" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "idx_attendance_work_date" ON "attendance_logs" USING btree ("work_date");--> statement-breakpoint
CREATE INDEX "idx_employees_full_name" ON "employees" USING btree ("full_name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_active_leave_emp_date" ON "leave_requests" USING btree ("employee_id","leave_date") WHERE "leave_requests"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "idx_leave_emp_date" ON "leave_requests" USING btree ("employee_id","leave_date");--> statement-breakpoint
CREATE INDEX "idx_leave_status" ON "leave_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_salary_payments_record_id" ON "salary_payments" USING btree ("salary_record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_salary_emp_month_year" ON "salary_records" USING btree ("employee_id","month","year");--> statement-breakpoint
CREATE INDEX "idx_salary_period" ON "salary_records" USING btree ("year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_assignment_exec_shop_date" ON "daily_assignments" USING btree ("executive_id","shop_id","assigned_date");--> statement-breakpoint
CREATE INDEX "idx_assignments_date" ON "daily_assignments" USING btree ("assigned_date");--> statement-breakpoint
CREATE INDEX "idx_assignments_exec_date" ON "daily_assignments" USING btree ("executive_id","assigned_date");--> statement-breakpoint
CREATE INDEX "idx_exec_shops_added_by" ON "executive_added_shops" USING btree ("added_by");--> statement-breakpoint
CREATE INDEX "idx_exec_shops_review_status" ON "executive_added_shops" USING btree ("review_status");--> statement-breakpoint
CREATE INDEX "idx_exec_shops_added_date" ON "executive_added_shops" USING btree ("added_date");--> statement-breakpoint
CREATE INDEX "idx_quotations_issued_date" ON "quotations" USING btree ("issued_date");--> statement-breakpoint
CREATE INDEX "idx_quotations_client" ON "quotations" USING btree ("client_name");--> statement-breakpoint
CREATE INDEX "idx_shop_history_shop_id" ON "shop_status_history" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "idx_shops_status" ON "shops" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_shops_archived" ON "shops" USING btree ("is_archived");--> statement-breakpoint
CREATE INDEX "idx_shops_follow_up" ON "shops" USING btree ("follow_up_date");--> statement-breakpoint
CREATE INDEX "idx_project_devs_employee" ON "project_developers" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_project_section" ON "project_tasks" USING btree ("project_id","section");--> statement-breakpoint
CREATE INDEX "idx_tasks_assigned_to" ON "project_tasks" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX "idx_tasks_status" ON "project_tasks" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_projects_status" ON "projects" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_projects_source_shop" ON "projects" USING btree ("source_shop_id") WHERE "projects"."source_shop_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_audit_created_at" ON "activity_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_entity" ON "activity_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_audit_module" ON "activity_logs" USING btree ("module");