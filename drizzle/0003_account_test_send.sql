ALTER TABLE "sending_accounts" ADD COLUMN "last_test_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "last_test_error" text;