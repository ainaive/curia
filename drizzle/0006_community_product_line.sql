-- Communities belong to a product line; requirements belong to a community
-- and take their product line from it.
--
-- "Team" in the requesting sense is renamed to "community" throughout, per
-- ADR 0024. Dev teams (dev_team) are a different concept and are untouched.
--
-- Renaming tables and columns keeps their foreign keys, indexes and primary
-- keys attached, so none of those are recreated. Their internal names still
-- read "requesting_team"; renaming constraints is cosmetic and was left out
-- to keep this migration as small as possible.

--> statement-breakpoint
ALTER TABLE "requesting_team" RENAME TO "community";--> statement-breakpoint
ALTER TABLE "requesting_team_alias" RENAME TO "community_alias";--> statement-breakpoint
ALTER TABLE "team_member" RENAME TO "community_member";--> statement-breakpoint
ALTER TABLE "community_alias" RENAME COLUMN "team_id" TO "community_id";--> statement-breakpoint
ALTER TABLE "community_member" RENAME COLUMN "team_id" TO "community_id";--> statement-breakpoint
ALTER TABLE "requirement" RENAME COLUMN "team_id" TO "community_id";--> statement-breakpoint
ALTER TABLE "import_job" RENAME COLUMN "team_id" TO "community_id";--> statement-breakpoint
ALTER TABLE "mapping_template" RENAME COLUMN "team_id" TO "community_id";

--> statement-breakpoint
-- A community must belong to exactly one product line. Added nullable first
-- so existing rows can be assigned a line before the constraint is enforced.
ALTER TABLE "community" ADD COLUMN "product_line_id" text;--> statement-breakpoint
CREATE INDEX "community_product_line_idx" ON "community" USING btree ("product_line_id");

--> statement-breakpoint
-- Every existing community goes to the "底座" product line, the line the
-- source spreadsheet used for all of its requirements. Admins can move a
-- community afterwards from the admin page.
INSERT INTO "product_line" ("id", "name")
VALUES ('product-line-dizuo', '底座')
ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint
UPDATE "community"
SET "product_line_id" = (SELECT "id" FROM "product_line" WHERE "name" = '底座')
WHERE "product_line_id" IS NULL;

--> statement-breakpoint
ALTER TABLE "community" ALTER COLUMN "product_line_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "community"
  ADD CONSTRAINT "community_product_line_id_product_line_id_fk"
  FOREIGN KEY ("product_line_id") REFERENCES "product_line" ("id");

--> statement-breakpoint
-- Requirements no longer carry their own product line: it follows from the
-- community. Any value previously stored here is dropped.
DROP INDEX "requirement_product_line_idx";--> statement-breakpoint
ALTER TABLE "requirement" DROP CONSTRAINT "requirement_product_line_id_product_line_id_fk";--> statement-breakpoint
ALTER TABLE "requirement" DROP COLUMN "product_line_id";
