CREATE TYPE "public"."account_auth_method" AS ENUM('oauth', 'app_password');--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "auth_method" "account_auth_method" DEFAULT 'oauth' NOT NULL;--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD COLUMN "encrypted_app_password" text;