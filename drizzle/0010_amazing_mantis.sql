ALTER TABLE "accounts" ADD COLUMN "rate_label" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "rate_bps" integer;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "ends_on" date;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "installments_left" integer;