"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { splitRules, splits, transactions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { todayISO } from "@/lib/dates";
import { isUUID } from "@/lib/guards";

export type SplitPart = { person: string; amount: number; paid: boolean };

async function ownedExpense(householdId: string, id: string) {
  if (!isUUID(id)) return null;
  const [t] = await db
    .select({ id: transactions.id, amount: transactions.amount, type: transactions.type })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.householdId, householdId)));
  return t && t.type === "expense" ? t : null;
}

/** Partes já cadastradas de um gasto e os nomes usados antes (para sugerir). */
export async function loadSplits(transactionId: string): Promise<{ parts: SplitPart[]; people: string[] }> {
  const user = await requireUser();
  const all = await db
    .select({ transactionId: splits.transactionId, person: splits.person, amount: splits.amount, paid: splits.paid })
    .from(splits)
    .where(eq(splits.householdId, user.householdId))
    .orderBy(asc(splits.createdAt));
  return {
    parts: all.filter((s) => s.transactionId === transactionId).map(({ person, amount, paid }) => ({ person, amount, paid })),
    people: [...new Set(all.map((s) => s.person))].sort((a, b) => a.localeCompare(b, "pt-BR")),
  };
}

/** Grava a divisão de um gasto (substitui a anterior, mantendo quem já tinha pago). Lista vazia desfaz a divisão. */
export async function saveSplits(transactionId: string, parts: { person: string; amount: number }[]): Promise<{ error?: string }> {
  const user = await requireUser();
  const tx = await ownedExpense(user.householdId, transactionId);
  if (!tx) return { error: "Só dá para dividir uma despesa sua." };
  if (!Array.isArray(parts) || parts.length > 30) return { error: "Divisão inválida." };
  const clean: { person: string; amount: number }[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const person = typeof p?.person === "string" ? p.person.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    if (!person) return { error: "Informe o nome de cada pessoa." };
    if (!Number.isInteger(p.amount) || p.amount <= 0) return { error: `Informe o valor de ${person}.` };
    if (seen.has(person.toLowerCase())) return { error: `${person} aparece mais de uma vez.` };
    seen.add(person.toLowerCase());
    clean.push({ person, amount: p.amount });
  }
  if (clean.reduce((s, p) => s + p.amount, 0) > tx.amount) return { error: "As partes somam mais que o valor do gasto." };

  await db.transaction(async (trx) => {
    const old = await trx.select().from(splits).where(eq(splits.transactionId, tx.id));
    const wasPaid = new Map(old.filter((o) => o.paid).map((o) => [o.person.toLowerCase(), o.paidAt]));
    await trx.delete(splits).where(eq(splits.transactionId, tx.id));
    if (clean.length) {
      await trx.insert(splits).values(
        clean.map((p) => ({
          householdId: user.householdId,
          transactionId: tx.id,
          person: p.person,
          amount: p.amount,
          paid: wasPaid.has(p.person.toLowerCase()),
          paidAt: wasPaid.get(p.person.toLowerCase()) ?? null,
        })),
      );
    }
  });
  revalidatePath("/", "layout");
  return {};
}

export async function setSplitPaid(id: string, paid: boolean): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db
    .update(splits)
    .set({ paid, paidAt: paid ? todayISO() : null })
    .where(and(eq(splits.id, id), eq(splits.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

/** Encerra uma divisão automática. As divisões já feitas continuam como estão. */
export async function removeSplitRule(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(splitRules).where(and(eq(splitRules.id, id), eq(splitRules.householdId, user.householdId)));
  revalidatePath("/dividir");
}
