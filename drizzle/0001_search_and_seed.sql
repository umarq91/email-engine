-- Trigram search over the fields the lead table searches (Supabase ships pg_trgm).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_search_trgm_idx" ON "leads" USING gin (
  (lower(coalesce("email", '') || ' ' || coalesce("first_name", '') || ' ' || coalesce("last_name", '') || ' ' ||
   coalesce("full_name", '') || ' ' || coalesce("company", '') || ' ' || coalesce("job_title", ''))) gin_trgm_ops
);
--> statement-breakpoint
INSERT INTO "app_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
