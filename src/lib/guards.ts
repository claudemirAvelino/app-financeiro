import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { accounts, categories } from "@/db/schema";

export async function ownedAccount(householdId: string, id: string) {
  const [a] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, id), eq(accounts.householdId, householdId)));
  return a ?? null;
}

export async function ownedCategory(householdId: string, id: string) {
  const [c] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.householdId, householdId)));
  return c ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUUID(s: unknown): s is string {
  return typeof s === "string" && UUID.test(s);
}
