import "server-only";
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { accounts, categories, dismissedInsights, goals, transactions } from "@/db/schema";
import { isCashType } from "./accountTypes";
import { invoiceDueDate } from "./cards";
import { addDays, addMonthsToMonth, monthEnd, monthOf, monthStart, todayISO } from "./dates";
import { freeBalance, type Commitment } from "./freeBalance";
import { buildInsights, type InsightTx } from "./insights";
import { planning } from "./planningData";
import { getAccounts, invoiceTotals, type AccountWithBalance } from "./queries";

/** Saldo livre de hoje: saldo das contas menos o que vence até o próximo recebimento e as reservas. */
export async function freeBalanceData(householdId: string, preloaded?: AccountWithBalance[]) {
  const today = todayISO();
  const horizon = monthEnd(addMonthsToMonth(monthOf(today), 1));
  const [accs, pending, invoices, reserves] = await Promise.all([
    preloaded ?? getAccounts(householdId),
    db
      .select({
        id: transactions.id, type: transactions.type, amount: transactions.amount, date: transactions.date,
        description: transactions.description, accountType: accounts.type,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(
        eq(transactions.householdId, householdId), eq(transactions.paid, false), ne(transactions.type, "transfer"),
        gte(transactions.date, addDays(today, -90)), lte(transactions.date, horizon),
      )),
    invoiceTotals(householdId),
    db.select({ saved: goals.savedAmount }).from(goals).where(and(eq(goals.householdId, householdId), eq(goals.heldInCash, true))),
  ]);
  const active = accs.filter((a) => !a.archived);
  const cash = active.filter((a) => isCashType(a.type)).reduce((s, a) => s + a.balance, 0);
  const commitments: Commitment[] = pending
    .filter((p) => p.type === "expense" && p.accountType !== "credit_card")
    .map((p) => ({ date: p.date, amount: p.amount, label: p.description, kind: "bill" as const }));
  for (const card of active.filter((a) => a.type === "credit_card")) {
    for (const inv of invoices.filter((i) => i.cardId === card.id)) {
      const open = inv.total - inv.paid;
      const due = invoiceDueDate(inv.month, card.dueDay ?? 10);
      // Fatura vencida há mais de 10 dias e ainda "aberta" quase sempre é pagamento que o banco não casou.
      // Menos de R$ 1,00 em aberto é resto de arredondamento do banco, não conta a pagar.
      if (open < 100 || due < addDays(today, -10) || due > horizon) continue;
      commitments.push({ date: due, amount: open, label: `Fatura ${card.name}`, kind: "invoice" });
    }
  }
  const expectedIncome = pending
    .filter((p) => p.type === "income" && p.date >= today)
    .map((p) => ({ date: p.date, amount: p.amount, label: p.description }));
  return {
    cash,
    ...freeBalance({
      today, cash, commitments, expectedIncome,
      reserved: reserves.reduce((s, r) => s + r.saved, 0), monthEnd: monthEnd(monthOf(today)),
    }),
  };
}

/** Alertas atuais da família, já sem os dispensados. */
export async function insightsData(householdId: string) {
  const today = todayISO();
  const since = monthStart(addMonthsToMonth(monthOf(today), -5));
  const [rows, bills, plan, dismissed] = await Promise.all([
    db
      .select({
        id: transactions.id, accountId: transactions.accountId, type: transactions.type, amount: transactions.amount,
        date: transactions.date, description: transactions.description, categoryId: transactions.categoryId,
        categoryName: categories.name, fixed: transactions.fixed, recurrenceId: transactions.recurrenceId,
        installmentNumber: transactions.installmentNumber, installmentTotal: transactions.installmentTotal,
        importHash: transactions.importHash,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(
        eq(transactions.householdId, householdId), eq(transactions.paid, true),
        inArray(transactions.type, ["income", "expense"]), gte(transactions.date, since), lte(transactions.date, today),
      )),
    db
      .select({ date: transactions.date, amount: transactions.amount, description: transactions.description })
      .from(transactions)
      .where(and(eq(transactions.householdId, householdId), eq(transactions.paid, false), eq(transactions.type, "expense"), gte(transactions.date, today))),
    planning(householdId),
    db.select({ key: dismissedInsights.key }).from(dismissedInsights).where(eq(dismissedInsights.householdId, householdId)),
  ]);
  const txs: InsightTx[] = rows.map((r) => ({ ...r, type: r.type as "income" | "expense", imported: r.importHash !== null }));
  return buildInsights(
    { today, rows: txs, bills, projection: plan.projection, plans: plan.installments.filter((p) => p.remaining >= 0) },
    new Set(dismissed.map((d) => d.key)),
  );
}
