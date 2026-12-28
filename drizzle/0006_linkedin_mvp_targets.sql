CREATE TABLE "linkedin_targets" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"requests" integer DEFAULT 3 NOT NULL,
	"messages" integer DEFAULT 3 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linkedin_requests_target_bounds" CHECK ("linkedin_targets"."requests" between 0 and 100),
	CONSTRAINT "linkedin_messages_target_bounds" CHECK ("linkedin_targets"."messages" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "linkedin_targets" ADD CONSTRAINT "linkedin_targets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Reverify previously imported connection flags that had no acceptance confirmation.
UPDATE "linkedin_people" p SET "step" = 'invite', "connected" = false, "version" = p."version" + 1
FROM "linkedin_campaigns" c
WHERE p."campaign_id" = c."id" AND c."plan" = 'basic' AND c."mode" = 'connect'
  AND btrim(c."sequence"->>'followUp') = '' AND btrim(c."sequence"->>'inmailBody') = ''
  AND btrim(c."sequence"->>'inmailSubject') = ''
  AND p."step" = 'message' AND NOT (p."history" @> '[{"event":"accepted"}]'::jsonb);
