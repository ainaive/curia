ALTER TABLE "sync_state" ALTER COLUMN "last_reconciled_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "last_attempted_at" timestamp with time zone;