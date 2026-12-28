CREATE TABLE "linkedin_sequences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sequence" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "linkedin_sequences" ADD CONSTRAINT "linkedin_sequences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "linkedin_sequences_owner_name_key" ON "linkedin_sequences" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "linkedin_sequences_owner_idx" ON "linkedin_sequences" USING btree ("user_id","updated_at");