CREATE TYPE "public"."task_priority" AS ENUM('Low', 'Medium', 'High');--> statement-breakpoint
ALTER TABLE "salary_records" ADD COLUMN "carry_forward_applied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "items" jsonb;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "priority" "task_priority" DEFAULT 'Medium' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "due_date" date;