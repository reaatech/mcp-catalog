ALTER TABLE "refresh_token_families" ADD COLUMN IF NOT EXISTS "token_id" uuid DEFAULT gen_random_uuid();--> statement-breakpoint
UPDATE "refresh_token_families" SET "token_id" = gen_random_uuid() WHERE "token_id" IS NULL;--> statement-breakpoint
ALTER TABLE "refresh_token_families" ALTER COLUMN "token_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "refresh_token_families_token_id_unique" ON "refresh_token_families" ("token_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rtf_family_idx" ON "refresh_token_families" ("family");
