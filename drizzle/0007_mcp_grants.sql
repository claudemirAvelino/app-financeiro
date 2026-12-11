CREATE TABLE "mcp_grants" (
  "code_hash" text PRIMARY KEY NOT NULL,
  "api_key_id" uuid NOT NULL REFERENCES "api_keys"("id") ON DELETE CASCADE,
  "challenge" text NOT NULL,
  "scope" text NOT NULL,
  "resource" text NOT NULL,
  "code_expires_at" timestamp NOT NULL,
  "access_hash" text UNIQUE,
  "access_expires_at" timestamp,
  "refresh_hash" text UNIQUE,
  "refresh_expires_at" timestamp
);
