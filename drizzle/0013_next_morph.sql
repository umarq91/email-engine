ALTER TABLE "linkedin_sessions" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "cooling_down_until" timestamp with time zone;