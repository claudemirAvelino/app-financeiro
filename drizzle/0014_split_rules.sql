CREATE TABLE "split_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"pattern" text NOT NULL,
	"person" text NOT NULL,
	"share_bps" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "splits" ADD COLUMN "payment_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "split_rules_household_idx" ON "split_rules" USING btree ("household_id");--> statement-breakpoint
ALTER TABLE "splits" ADD CONSTRAINT "splits_payment_transaction_id_transactions_id_fk" FOREIGN KEY ("payment_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;