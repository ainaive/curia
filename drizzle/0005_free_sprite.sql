CREATE TABLE "product_line" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_line_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "requesting_team_alias" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"alias" text NOT NULL,
	"alias_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requesting_team_alias_alias_key_unique" UNIQUE("alias_key")
);
--> statement-breakpoint
ALTER TABLE "requirement" ADD COLUMN "product_line_id" text;--> statement-breakpoint
ALTER TABLE "requesting_team_alias" ADD CONSTRAINT "requesting_team_alias_team_id_requesting_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."requesting_team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "requesting_team_alias_team_idx" ON "requesting_team_alias" USING btree ("team_id");--> statement-breakpoint
ALTER TABLE "requirement" ADD CONSTRAINT "requirement_product_line_id_product_line_id_fk" FOREIGN KEY ("product_line_id") REFERENCES "public"."product_line"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "requirement_product_line_idx" ON "requirement" USING btree ("product_line_id");