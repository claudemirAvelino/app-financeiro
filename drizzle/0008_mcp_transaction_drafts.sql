CREATE TABLE "mcp_transaction_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" text NOT NULL,
	"reference" text NOT NULL,
	"account_id" uuid NOT NULL,
	"category_id" uuid,
	"type" text NOT NULL,
	"amount" integer NOT NULL,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"paid" boolean NOT NULL,
	"expires_at" timestamp NOT NULL,
	"approved_at" timestamp,
	"transaction_id" uuid
);
--> statement-breakpoint
ALTER TABLE "mcp_transaction_drafts" ADD CONSTRAINT "mcp_transaction_drafts_grant_id_mcp_grants_code_hash_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mcp_grants"("code_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_draft_grant_reference_idx" ON "mcp_transaction_drafts" USING btree ("grant_id","reference");