ALTER TYPE "public"."account_auth_method" ADD VALUE 'password';--> statement-breakpoint
ALTER TYPE "public"."account_provider" ADD VALUE 'smtp' BEFORE 'test';--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "smtp_host" text;--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "smtp_port" integer;--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "smtp_username" text;