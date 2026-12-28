ALTER TABLE "linkedin_campaigns" ADD COLUMN "graph" jsonb;--> statement-breakpoint
ALTER TABLE "linkedin_people" ADD COLUMN "active_node_id" text;--> statement-breakpoint
ALTER TABLE "linkedin_sequences" ADD COLUMN "graph" jsonb;