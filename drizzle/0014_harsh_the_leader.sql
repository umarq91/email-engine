ALTER TABLE "linkedin_sessions" ADD COLUMN "last_sync_note" text;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "last_sync_at" timestamp with time zone;