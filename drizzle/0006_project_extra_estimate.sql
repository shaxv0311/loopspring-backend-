ALTER TABLE "projects"
  ADD COLUMN "extra_project_amount" numeric(12, 2) NOT NULL DEFAULT '0.00';

ALTER TABLE "shops"
  ADD COLUMN "extra_project_amount" numeric(12, 2) NOT NULL DEFAULT '0.00';
