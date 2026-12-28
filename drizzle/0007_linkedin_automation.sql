CREATE TABLE "linkedin_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider_account_id" text NOT NULL,
	"provider_user_id" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'connecting' NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"profile_url" text DEFAULT '' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linkedin_accounts_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "linkedin_accounts_provider_account_id_unique" UNIQUE("provider_account_id")
);
--> statement-breakpoint
CREATE TABLE "linkedin_auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linkedin_auth_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "linkedin_automation_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"provider_action_id" text,
	"provider_chat_id" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "linkedin_campaigns" ADD COLUMN "automation_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD COLUMN "provider_person_id" text;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD COLUMN "provider_chat_id" text;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD COLUMN "automation_error" text;--> statement-breakpoint
ALTER TABLE "linkedin_accounts" ADD CONSTRAINT "linkedin_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_auth_sessions" ADD CONSTRAINT "linkedin_auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_automation_jobs" ADD CONSTRAINT "linkedin_automation_jobs_account_id_linkedin_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."linkedin_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_automation_jobs" ADD CONSTRAINT "linkedin_automation_jobs_person_id_linkedin_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."linkedin_people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linkedin_auth_sessions_expiry_idx" ON "linkedin_auth_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_automation_person_action_key" ON "linkedin_automation_jobs" USING btree ("person_id","action");--> statement-breakpoint
CREATE INDEX "linkedin_automation_account_status_idx" ON "linkedin_automation_jobs" USING btree ("account_id","status","updated_at");