CREATE TABLE "linkedin_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sender_name" text NOT NULL,
	"sender_url" text NOT NULL,
	"plan" text NOT NULL,
	"mode" text NOT NULL,
	"sequence" jsonb NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "linkedin_identities" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linkedin_identities_subject_unique" UNIQUE("subject")
);
--> statement-breakpoint
CREATE TABLE "linkedin_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid,
	"profile_url" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"company" text NOT NULL,
	"connected" boolean NOT NULL,
	"step" text NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"handed_off_at" timestamp with time zone,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "linkedin_campaigns" ADD CONSTRAINT "linkedin_campaigns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_identities" ADD CONSTRAINT "linkedin_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD CONSTRAINT "linkedin_people_campaign_id_linkedin_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."linkedin_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD CONSTRAINT "linkedin_people_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linkedin_campaign_owner_idx" ON "linkedin_campaigns" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "linkedin_queue_idx" ON "linkedin_people" USING btree ("campaign_id","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_campaign_profile_key" ON "linkedin_people" USING btree ("campaign_id","profile_url");--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_active_profile_key" ON "linkedin_people" USING btree ("profile_url") WHERE "linkedin_people"."step" not in ('done', 'stopped', 'replied');