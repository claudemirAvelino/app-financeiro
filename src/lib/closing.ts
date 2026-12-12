import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { monthClosings, type ClosingSnapshot } from "@/db/schema";
import { monthEnd, monthOf, monthStart } from "./dates";
import { expensesByCategory, getBudgets, listTransactions } from "./queries";
import { wealthHistory } from "./wealth";

/** Fechamento em vigor do mês (o mais recente que não foi reaberto), ou null. */
export async function activeClosing(householdId: string, month: string) {
  const [row] = await db
    .select()
    .from(monthClosings)
    .where(and(eq(monthClosings.householdId, householdId), eq(monthClosings.month, month), isNull(monthClosings.reopenedAt)))
    .orderBy(desc(monthClosings.closedAt))
    .limit(1);
  return row ?? null;
}

/** Mensagem de erro se a data cai num mês fechado; null se pode alterar. */
export async function closedMonthError(householdId: string, ...dates: (string | null | undefined)[]): Promise<string | null> {
  for (const m of new Set(dates.filter((d): d is string => Boolean(d)).map(monthOf))) {
    if (await activeClosing(householdId, m)) {
      const [y, mm] = m.split("-");
      return `O mês ${mm}/${y} está fechado. Reabra em Planejamento → Fechamento para alterar.`;
    }
  }
  return null;
}

/** Previsto x realizado do mês, por categoria, com o que ficou pendente e o patrimônio no fim do mês. */
export async function closingSummary(householdId: string, month: string): Promise<ClosingSnapshot> {
  const [rows, byCategory, budgets, wealth] = await Promise.all([
    listTransactions(householdId, { from: monthStart(month), to: monthEnd(month), limit: 5000 }),
    expensesByCategory(householdId, month),
    getBudgets(householdId),
    wealthHistory(householdId, 24),
  ]);
  const real = rows.filter((r) => r.type !== "transfer");
  const sum = (f: (r: (typeof real)[number]) => boolean) => real.filter(f).reduce((s, r) => s + r.amount, 0);
  // Previsto = o que estava combinado: contas fixas, contas a pagar/receber e parcelas, pagas ou não.
  const planned = (r: (typeof real)[number]) => Boolean(r.recurrenceId || r.bill || r.installmentGroup);
  const w = wealth.find((x) => x.month === month);
  return {
    income: sum((r) => r.type === "income" && r.paid),
    expense: sum((r) => r.type === "expense" && r.paid),
    plannedIncome: sum((r) => r.type === "income" && planned(r)),
    plannedExpense: sum((r) => r.type === "expense" && planned(r)),
    pendingBills: sum((r) => r.type === "expense" && !r.paid),
    netWorth: w ? w.net : null,
    categories: byCategory.slice(0, 30).map((c) => ({
      name: c.name, total: c.total, budget: budgets.find((b) => b.categoryId === c.categoryId)?.amount ?? null,
    })),
  };
}
