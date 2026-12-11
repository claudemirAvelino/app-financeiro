ALTER TABLE "rules" ADD COLUMN "fixed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "fixed" boolean DEFAULT false NOT NULL;