CREATE TYPE "public"."proposal_status" AS ENUM('submitted', 'revision_requested', 'approved');--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"allocation_id" uuid NOT NULL,
	"doc_url" text NOT NULL,
	"summary" text NOT NULL,
	"status" "proposal_status" DEFAULT 'submitted' NOT NULL,
	"admin_note" text,
	"revision_count" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_allocation_uq" UNIQUE("allocation_id")
);
--> statement-breakpoint
ALTER TABLE "allocations" ADD COLUMN "proposal_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "allocations" ADD COLUMN "proposal_submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "allocations" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."allocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposals_status_idx" ON "proposals" USING btree ("status");--> statement-breakpoint
CREATE INDEX "allocations_proposal_due_idx" ON "allocations" USING btree ("proposal_due_at") WHERE "allocations"."status" = 'active' AND "allocations"."proposal_submitted_at" IS NULL;--> statement-breakpoint
-- Alokasi lama yang sudah batal: dibatalkan admin (fitur hangus otomatis belum ada saat itu).
UPDATE "allocations" SET "cancel_reason" = 'admin' WHERE "status" = 'cancelled' AND "cancel_reason" IS NULL;
