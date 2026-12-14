import "server-only";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { splitRules, splits, transactions } from "@/db/schema";
import { addDays, todayISO } from "@/lib/dates";
import { normalizeDescription } from "@/lib/import";

/** Quantos dias depois do gasto ainda aceitamos o pagamento da parte da pessoa. */
const PAYMENT_WINDOW_DAYS = 45;
/** Até quanto tempo atrás as regras alcançam gastos já gravados. */
const LOOKBACK_DAYS = 150;

/** Parte da pessoa num gasto, em centavos (metade de R$ 104,90 = R$ 52,45). */
export function shareOf(amount: number, shareBps: number): number {
  return Math.round((amount * shareBps) / 10_000);
}

/**
 * Aplica as divisões automáticas da família e casa os reembolsos:
 * 1. toda despesa que casa com uma regra e ainda não foi dividida ganha a parte da pessoa;
 * 2. toda parte em aberto procura uma receita do mesmo valor, em nome da pessoa, até 45 dias
 *    depois do gasto; achando, a parte fica paga e a receita passa a ser reembolso (não renda).
 * Pode rodar quantas vezes for: não duplica nada.
 */
export async function applySplitRules(householdId: string): Promise<{ created: number; settled: number }> {
  const since = addDays(todayISO(), -LOOKBACK_DAYS);
  const rules = await db.select().from(splitRules).where(eq(splitRules.householdId, householdId));
  let created = 0;
  if (rules.length) {
    const expenses = await db
      .select({ id: transactions.id, description: transactions.description, amount: transactions.amount })
      .from(transactions)
      .where(and(eq(transactions.householdId, householdId), eq(transactions.type, "expense"), gte(transactions.date, since)));
    const existing = await db.select({ transactionId: splits.transactionId }).from(splits).where(eq(splits.householdId, householdId));
    const already = new Set(existing.map((s) => s.transactionId));
    for (const rule of rules) {
      const pattern = normalizeDescription(rule.pattern);
      for (const e of expenses) {
        if (already.has(e.id) || !normalizeDescription(e.description).includes(pattern)) continue;
        const amount = shareOf(e.amount, rule.shareBps);
        if (amount <= 0 || amount > e.amount) continue;
        await db.insert(splits).values({ householdId, transactionId: e.id, person: rule.person, amount });
        already.add(e.id);
        created++;
      }
    }
  }

  const open = await db
    .select({ id: splits.id, person: splits.person, amount: splits.amount, date: transactions.date })
    .from(splits)
    .innerJoin(transactions, eq(transactions.id, splits.transactionId))
    .where(and(eq(splits.householdId, householdId), eq(splits.paid, false), gte(transactions.date, since)))
    .orderBy(transactions.date);
  let settled = 0;
  if (open.length) {
    const used = new Set(
      (await db.select({ id: splits.paymentTransactionId }).from(splits).where(and(eq(splits.householdId, householdId), isNotNull(splits.paymentTransactionId))))
        .map((r) => r.id!),
    );
    const incomes = await db
      .select({ id: transactions.id, description: transactions.description, amount: transactions.amount, date: transactions.date })
      .from(transactions)
      .where(and(
        eq(transactions.householdId, householdId), eq(transactions.type, "income"), eq(transactions.paid, true),
        gte(transactions.date, since), inArray(transactions.amount, [...new Set(open.map((o) => o.amount))]),
      ))
      .orderBy(transactions.date);
    for (const part of open) {
      const person = normalizeDescription(part.person);
      const limit = addDays(part.date, PAYMENT_WINDOW_DAYS);
      const hit = incomes.find((i) =>
        !used.has(i.id) && i.amount === part.amount && i.date >= part.date && i.date <= limit && normalizeDescription(i.description).includes(person));
      if (!hit) continue;
      await db.update(splits).set({ paid: true, paidAt: hit.date, paymentTransactionId: hit.id }).where(eq(splits.id, part.id));
      used.add(hit.id);
      settled++;
    }
  }
  return { created, settled };
}

/** Receitas que são reembolso de gasto dividido: não contam como renda. */
export async function reimbursementIds(householdId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: splits.paymentTransactionId })
    .from(splits)
    .where(and(eq(splits.householdId, householdId), isNotNull(splits.paymentTransactionId)));
  return new Set(rows.map((r) => r.id!));
}
