CREATE TABLE "linkedin_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"direction" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"source" text DEFAULT 'linkedin' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "linkedin_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"conversation_id" text NOT NULL,
	"participant_name" text DEFAULT '' NOT NULL,
	"participant_url" text DEFAULT '' NOT NULL,
	"snippet" text DEFAULT '' NOT NULL,
	"unread" boolean DEFAULT false NOT NULL,
	"last_activity_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "access_level" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "member_id" text;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "public_identifier" text;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "member_name" text;--> statement-breakpoint
ALTER TABLE "linkedin_sessions" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "linkedin_messages" ADD CONSTRAINT "linkedin_messages_thread_id_linkedin_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."linkedin_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linkedin_threads" ADD CONSTRAINT "linkedin_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_messages_external_key" ON "linkedin_messages" USING btree ("thread_id","external_id");--> statement-breakpoint
CREATE INDEX "linkedin_messages_thread_idx" ON "linkedin_messages" USING btree ("thread_id","sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_threads_conversation_key" ON "linkedin_threads" USING btree ("user_id","conversation_id");--> statement-breakpoint
CREATE INDEX "linkedin_threads_activity_idx" ON "linkedin_threads" USING btree ("user_id","last_activity_at");--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_sessions_member_key" ON "linkedin_sessions" USING btree ("member_id");