ALTER TABLE "project_contacts" ADD COLUMN "pic_role" text;--> statement-breakpoint
ALTER TABLE "project_contacts" ADD COLUMN "maps_url" text;--> statement-breakpoint
ALTER TABLE "project_contacts" ADD COLUMN "group_name" text;--> statement-breakpoint
ALTER TABLE "project_contacts" ADD COLUMN "group_url" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "profile" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "problem_note" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "outputs" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "business_facts" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deadline" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "duration" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "work_format" text;