import "server-only";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { accounts, recurrences, splits, transactions } from "@/db/schema";
import { addMonthsToMonth, monthOf, todayISO } from "./dates";
import { reimbursementIds } from "./splitRules";
import { installmentPlans, monthlyBreakdown, project, type PlanRecurrence, type PlanTx } from "./planning";

/** Tudo o que a tela de planejamento (e a API) mostra: sobra dos meses, projeção e parcelamentos. */
export async function planning(householdId: string, opts: { history?: number; horizon?: number } = {}) {
  const history = opts.history ?? 6;
  const horizon = opts.horizon ?? 12;
  const today = todayISO();
  const current = monthOf(today);
  const first = addMonthsToMonth(current, -(history - 1));
  const [refunds, rows, shares, recs] = await Promise.all([
    reimbursementIds(householdId),
    db
      .select({
        id: transactions.id, accountId: transactions.accountId, accountName: accounts.name, type: transactions.type,
        amount: transactions.amount, date: transactions.date, description: transactions.description,
        categoryId: transactions.categoryId, fixed: transactions.fixed, recurrenceId: transactions.recurrenceId,
        installmentNumber: transactions.installmentNumber, installmentTotal: transactions.installmentTotal, paid: transactions.paid,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      // Conta de vale fica fora: o crédito não é renda e o que se paga com ele não sai do bolso.
      .where(and(eq(transactions.householdId, householdId), ne(transactions.type, "transfer"), ne(accounts.type, "benefit"), gte(transactions.date, `${first}-01`))),
    db
      .select({ transactionId: splits.transactionId, total: sql<string>`sum(${splits.amount})` })
      .from(splits)
      .where(eq(splits.householdId, householdId))
      .groupBy(splits.transactionId),
    db
      .select()
      .from(recurrences)
      .where(and(
        eq(recurrences.householdId, householdId), eq(recurrences.active, true), inArray(recurrences.type, ["income", "expense"]),
        sql`${recurrences.accountId} not in (select a.id from accounts a where a.type = 'benefit')`,
      )),
  ]);
  const shared = new Map(shares.map((s) => [s.transactionId, Number(s.total)]));
  // Só o que aconteceu de fato (pago) ou ainda vai acontecer; previsão vencida e não paga não entra.
  const txs: PlanTx[] = rows
    // Reembolso de gasto dividido não é renda: o gasto já entra só com a nossa parte.
    .filter((r) => (r.paid || r.date >= today) && !refunds.has(r.id))
    .map((r) => ({ ...r, type: r.type as "income" | "expense", amount: Math.max(0, r.amount - (shared.get(r.id) ?? 0)) }));
  const paidIds = new Set(rows.filter((r) => r.paid).map((r) => r.id));
  const done = txs.filter((t) => t.date <= today && paidIds.has(t.id));
  const months = Array.from({ length: history }, (_, i) => addMonthsToMonth(first, i));
  const planRecs: PlanRecurrence[] = recs.map((r) => ({
    type: r.type, amount: r.amount, frequency: r.frequency, startDate: r.startDate, endDate: r.endDate,
    categoryId: r.categoryId, accountId: r.accountId, description: r.description,
  }));
  const { plans } = installmentPlans(txs, current);
  return {
    current,
    breakdown: monthlyBreakdown(done, months),
    projection: project(txs, planRecs, current, horizon),
    installments: plans,
  };
}
