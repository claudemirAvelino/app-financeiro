import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Valida "Authorization: Bearer fin_…" e devolve a família e o usuário donos da chave. */
export async function authenticateApi(request: Request): Promise<{ householdId: string; userId: string } | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(fin_[A-Za-z0-9_-]{20,})$/.exec(header.trim());
  if (!match) return null;
  const [row] = await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.keyHash, hashApiKey(match[1])))
    .returning({ householdId: apiKeys.householdId, userId: apiKeys.userId });
  return row ?? null;
}
