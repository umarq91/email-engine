CREATE TYPE "public"."account_provider" AS ENUM('gmail', 'test');--> statement-breakpoint
CREATE TYPE "public"."account_status" AS ENUM('active', 'reauth_required', 'rate_limited', 'disconnected', 'error');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'ready_for_review', 'approved', 'scheduled', 'sending', 'paused', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('processing', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('pending', 'approved', 'rejected', 'queued', 'sending', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."send_outcome" AS ENUM('sent', 'simulated', 'retrying', 'failed', 'skipped', 'requeued');--> statement-breakpoint
CREATE TYPE "public"."sending_job_status" AS ENUM('queued', 'active', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."suppression_kind" AS ENUM('email', 'domain');--> statement-breakpoint
CREATE TYPE "public"."suppression_reason" AS ENUM('unsubscribed', 'manual', 'bounced', 'complaint');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('owner', 'member');--> statement-breakpoint
CREATE TABLE "app_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"company_name" text DEFAULT '' NOT NULL,
	"postal_address" text DEFAULT '' NOT NULL,
	"unsubscribe_text" text DEFAULT 'If you''d prefer not to hear from me again, you can unsubscribe here:' NOT NULL,
	"default_timezone" text DEFAULT 'UTC' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_settings_singleton" CHECK ("app_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_leads" (
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_leads_campaign_id_lead_id_pk" PRIMARY KEY("campaign_id","lead_id")
);
--> statement-breakpoint
CREATE TABLE "campaign_sending_accounts" (
	"campaign_id" uuid NOT NULL,
	"sending_account_id" uuid NOT NULL,
	CONSTRAINT "campaign_sending_accounts_campaign_id_sending_account_id_pk" PRIMARY KEY("campaign_id","sending_account_id")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"template_id" uuid,
	"subject_template" text,
	"body_template" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"window_start_minute" smallint DEFAULT 540 NOT NULL,
	"window_end_minute" smallint DEFAULT 1020 NOT NULL,
	"send_days" smallint[] DEFAULT '{1,2,3,4,5}'::smallint[] NOT NULL,
	"daily_limit" integer DEFAULT 50 NOT NULL,
	"interval_seconds" integer DEFAULT 120 NOT NULL,
	"scheduled_at" timestamp with time zone,
	"generated_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_window_valid" CHECK ("campaigns"."window_start_minute" >= 0 and "campaigns"."window_end_minute" <= 1440 and "campaigns"."window_start_minute" < "campaigns"."window_end_minute"),
	CONSTRAINT "campaigns_daily_limit_range" CHECK ("campaigns"."daily_limit" between 1 and 2000),
	CONSTRAINT "campaigns_interval_range" CHECK ("campaigns"."interval_seconds" between 10 and 86400)
);
--> statement-breakpoint
CREATE TABLE "email_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generated_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"is_edited" boolean DEFAULT false NOT NULL,
	"missing_variables" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" "message_status" DEFAULT 'pending' NOT NULL,
	"status_reason" text,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"sending_account_id" uuid,
	"queued_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"is_test" boolean DEFAULT false NOT NULL,
	"rfc_message_id" text,
	"provider_message_id" text,
	"provider_thread_id" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generated_messages_requires_approval" CHECK ("generated_messages"."status" not in ('queued', 'sending', 'sent') or "generated_messages"."approved_at" is not null),
	CONSTRAINT "generated_messages_sent_has_time" CHECK ("generated_messages"."status" <> 'sent' or "generated_messages"."sent_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "lead_import_items" (
	"import_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"row_number" integer,
	CONSTRAINT "lead_import_items_import_id_lead_id_pk" PRIMARY KEY("import_id","lead_id")
);
--> statement-breakpoint
CREATE TABLE "lead_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_name" text NOT NULL,
	"file_type" text NOT NULL,
	"status" "import_status" DEFAULT 'processing' NOT NULL,
	"duplicate_strategy" text DEFAULT 'skip' NOT NULL,
	"column_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"unchanged_count" integer DEFAULT 0 NOT NULL,
	"rejected_count" integer DEFAULT 0 NOT NULL,
	"excluded_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"email_valid" boolean DEFAULT true NOT NULL,
	"first_name" text,
	"last_name" text,
	"full_name" text,
	"company" text,
	"website" text,
	"job_title" text,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"source_import_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sending_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "account_provider" NOT NULL,
	"email" text NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"status" "account_status" DEFAULT 'active' NOT NULL,
	"encrypted_refresh_token" text,
	"encrypted_access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"scopes" text,
	"daily_limit" integer DEFAULT 100 NOT NULL,
	"min_interval_seconds" integer DEFAULT 90 NOT NULL,
	"next_available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rate_limited_until" timestamp with time zone,
	"last_error" text,
	"last_used_at" timestamp with time zone,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sending_accounts_daily_limit_range" CHECK ("sending_accounts"."daily_limit" between 1 and 2000),
	CONSTRAINT "sending_accounts_interval_range" CHECK ("sending_accounts"."min_interval_seconds" between 10 and 86400)
);
--> statement-breakpoint
CREATE TABLE "sending_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"sending_account_id" uuid NOT NULL,
	"status" "sending_job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sending_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"message_id" uuid,
	"campaign_id" uuid,
	"sending_account_id" uuid,
	"to_email" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"outcome" "send_outcome" NOT NULL,
	"is_test" boolean DEFAULT false NOT NULL,
	"error_code" text,
	"error_message" text,
	"provider_message_id" text,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" text,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "suppression_kind" NOT NULL,
	"value" text NOT NULL,
	"reason" "suppression_reason" NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unsubscribe_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"message_id" uuid,
	"campaign_id" uuid,
	"method" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'member' NOT NULL,
	"disabled_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "worker_heartbeats" (
	"worker_id" text PRIMARY KEY NOT NULL,
	"hostname" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_leads" ADD CONSTRAINT "campaign_leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_leads" ADD CONSTRAINT "campaign_leads_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_sending_accounts" ADD CONSTRAINT "campaign_sending_accounts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_sending_accounts" ADD CONSTRAINT "campaign_sending_accounts_sending_account_id_sending_accounts_id_fk" FOREIGN KEY ("sending_account_id") REFERENCES "public"."sending_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_template_id_email_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."email_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_messages" ADD CONSTRAINT "generated_messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_messages" ADD CONSTRAINT "generated_messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_messages" ADD CONSTRAINT "generated_messages_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_messages" ADD CONSTRAINT "generated_messages_sending_account_id_sending_accounts_id_fk" FOREIGN KEY ("sending_account_id") REFERENCES "public"."sending_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_import_items" ADD CONSTRAINT "lead_import_items_import_id_lead_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."lead_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_import_items" ADD CONSTRAINT "lead_import_items_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_imports" ADD CONSTRAINT "lead_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_import_id_lead_imports_id_fk" FOREIGN KEY ("source_import_id") REFERENCES "public"."lead_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_accounts" ADD CONSTRAINT "sending_accounts_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_jobs" ADD CONSTRAINT "sending_jobs_message_id_generated_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."generated_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_jobs" ADD CONSTRAINT "sending_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_jobs" ADD CONSTRAINT "sending_jobs_sending_account_id_sending_accounts_id_fk" FOREIGN KEY ("sending_account_id") REFERENCES "public"."sending_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_logs" ADD CONSTRAINT "sending_logs_message_id_generated_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."generated_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_logs" ADD CONSTRAINT "sending_logs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sending_logs" ADD CONSTRAINT "sending_logs_sending_account_id_sending_accounts_id_fk" FOREIGN KEY ("sending_account_id") REFERENCES "public"."sending_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unsubscribe_records" ADD CONSTRAINT "unsubscribe_records_message_id_generated_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."generated_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unsubscribe_records" ADD CONSTRAINT "unsubscribe_records_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_action_idx" ON "audit_logs" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "campaign_leads_lead_idx" ON "campaign_leads" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "campaign_sending_accounts_account_idx" ON "campaign_sending_accounts" USING btree ("sending_account_id");--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("status");--> statement-breakpoint
CREATE INDEX "email_templates_updated_idx" ON "email_templates" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "generated_messages_campaign_lead_key" ON "generated_messages" USING btree ("campaign_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "generated_messages_campaign_email_key" ON "generated_messages" USING btree ("campaign_id","to_email");--> statement-breakpoint
CREATE INDEX "generated_messages_campaign_status_idx" ON "generated_messages" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "generated_messages_account_sent_idx" ON "generated_messages" USING btree ("sending_account_id","sent_at");--> statement-breakpoint
CREATE INDEX "generated_messages_active_idx" ON "generated_messages" USING btree ("status","updated_at") WHERE "generated_messages"."status" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX "lead_import_items_lead_idx" ON "lead_import_items" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_imports_created_idx" ON "lead_imports" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_email_key" ON "leads" USING btree ("email");--> statement-breakpoint
CREATE INDEX "leads_created_idx" ON "leads" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "leads_company_idx" ON "leads" USING btree ("company");--> statement-breakpoint
CREATE UNIQUE INDEX "sending_accounts_provider_email_key" ON "sending_accounts" USING btree ("provider","email");--> statement-breakpoint
CREATE UNIQUE INDEX "sending_jobs_one_live_per_message" ON "sending_jobs" USING btree ("message_id") WHERE "sending_jobs"."status" in ('queued', 'active');--> statement-breakpoint
CREATE INDEX "sending_jobs_status_idx" ON "sending_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "sending_logs_created_idx" ON "sending_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sending_logs_campaign_idx" ON "sending_logs" USING btree ("campaign_id","created_at");--> statement-breakpoint
CREATE INDEX "sending_logs_message_idx" ON "sending_logs" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppressions_kind_value_key" ON "suppressions" USING btree ("kind","value");--> statement-breakpoint
CREATE INDEX "unsubscribe_records_email_idx" ON "unsubscribe_records" USING btree ("email");--> statement-breakpoint
CREATE INDEX "unsubscribe_records_created_idx" ON "unsubscribe_records" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree (lower("email"));