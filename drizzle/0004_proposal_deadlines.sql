ALTER TYPE "public"."proposal_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TABLE "allocations" ADD COLUMN "proposal_reminder_sent_at" timestamp with time zone;--> statement-breakpoint
-- Revisi yang sedang berjalan ikut aturan baru: tenggat kirim ulang 24 jam sejak migrasi ini.
UPDATE "allocations" a SET "proposal_submitted_at" = NULL, "proposal_due_at" = now() + interval '24 hours'
FROM "proposals" p
WHERE p."allocation_id" = a."id" AND p."status" = 'revision_requested' AND a."status" = 'active';
