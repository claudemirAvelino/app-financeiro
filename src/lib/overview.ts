import "server-only";
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { accounts, bankConnections, categories, dismissedInsights, goals, recurrences, transactions } from "@/db/schema";
import { isCashType } from "./accountTypes";
import { invoiceDueDate, invoiceLeft } from "./cards";
import { addDays, addMonthsToMonth, monthEnd, monthOf, monthStart, todayISO } from "./dates";
import { freeBalance, type Commitment } from "./freeBalance";
import { buildMonthView, type ExpectedBill, type MVTx } from "./monthView";
import { buildInsights, type InsightTx } from "./insights";
import { planning } from "./planningData";
import { getAccounts, invoiceTotals, type AccountWithBalance } from "./queries";

/** Saldo livre de hoje: saldo das contas menos o que vence até o próximo recebimento e as reservas. */
export async function freeBalanceData(householdId: string, preloaded?: AccountWithBalance[], expectedBills: ExpectedBill[] = []) {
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
    .filter((p) => p.type === "expense" && p.accountType !== "credit_card" && p.accountType !== "benefit")
    .map((p) => ({ date: p.date, amount: p.amount, label: p.description, kind: "bill" as const }));
  // Custos fixos que se repetem todo mês e ainda não caíram (financiamento, seguro…), mesmo sem cadastro.
  for (const e of expectedBills) commitments.push({ date: e.date, amount: e.amount, label: `${e.label} (previsto)`, kind: "bill" });
  for (const card of active.filter((a) => a.type === "credit_card")) {
    for (const inv of invoices.filter((i) => i.cardId === card.id)) {
      const open = invoiceLeft(inv.total, inv.paid);
      const due = invoiceDueDate(inv.month, card.dueDay ?? 10);
      // Fatura vencida há mais de 10 dias e ainda "aberta" quase sempre é pagamento que o banco não casou.
      if (open <= 0 || due < addDays(today, -10) || due > horizon) continue;
      commitments.push({ date: due, amount: open, label: `Fatura ${card.name}`, kind: "invoice" });
    }
  }
  const expectedIncome = pending
    .filter((p) => p.type === "income" && p.date >= today && p.accountType !== "benefit")
    .map((p) => ({ date: p.date, amount: p.amount, label: p.description }));
  return {
    cash,
    /** Tudo o que vence e tudo o que entra até o fim do mês que vem (base do alerta de falta de saldo). */
    flow: { commitments, expectedIncome },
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
  const [rows, bills, plan, free, dismissed] = await Promise.all([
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
    freeBalanceData(householdId),
    db.select({ key: dismissedInsights.key }).from(dismissedInsights).where(eq(dismissedInsights.householdId, householdId)),
  ]);
  const txs: InsightTx[] = rows.map((r) => ({ ...r, type: r.type as "income" | "expense", imported: r.importHash !== null }));
  return buildInsights(
    {
      today, rows: txs, bills, projection: plan.projection, plans: plan.installments.filter((p) => p.remaining >= 0),
      cashflow: {
        cash: free.cash,
        income: free.flow.expectedIncome,
        out: free.flow.commitments.map((c) => ({ date: c.date, amount: c.amount, description: c.label })),
      },
    },
    new Set(dismissed.map((d) => d.key)),
  );
}

/** Painel "Seu mês" da tela inicial: saldo, renda, custo do mês, custo fixo, parcelas e previsão. */
export async function monthViewData(householdId: string, preloaded?: AccountWithBalance[]) {
  const today = todayISO();
  const from = monthStart(addMonthsToMonth(monthOf(today), -4));
  const [accs, rows, recs, invoices, syncs] = await Promise.all([
    preloaded ?? getAccounts(householdId),
    db
      .select({
        id: transactions.id, accountId: transactions.accountId, accountName: accounts.name, accountType: accounts.type,
        type: transactions.type, amount: transactions.amount, date: transactions.date, description: transactions.description,
        paid: transactions.paid, fixed: transactions.fixed, recurrenceId: transactions.recurrenceId, invoiceMonth: transactions.invoiceMonth,
        installmentNumber: transactions.installmentNumber, installmentTotal: transactions.installmentTotal,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(eq(transactions.householdId, householdId), ne(transactions.type, "transfer"), gte(transactions.date, from))),
    db
      .select({
        type: recurrences.type, amount: recurrences.amount, frequency: recurrences.frequency, description: recurrences.description,
        accountId: recurrences.accountId, accountType: accounts.type, endDate: recurrences.endDate, matchPattern: recurrences.matchPattern,
      })
      .from(recurrences)
      .innerJoin(accounts, eq(accounts.id, recurrences.accountId))
      .where(and(eq(recurrences.householdId, householdId), eq(recurrences.active, true))),
    invoiceTotals(householdId),
    db.select({ at: bankConnections.lastSyncAt }).from(bankConnections).where(eq(bankConnections.householdId, householdId)),
  ]);
  const active = accs.filter((a) => !a.archived);
  // O saldo é tão recente quanto a conexão sincronizada há mais tempo.
  const synced = syncs.map((s) => s.at).filter((d): d is Date => d !== null);
  const lastSync = synced.length ? new Date(Math.min(...synced.map((d) => d.getTime()))) : null;
  const view = buildMonthView({
    today,
    cashAccounts: active
      .filter((a) => isCashType(a.type))
      .map((a) => ({ id: a.id, name: a.type === "savings" ? `${a.name} (poupança)` : a.name, balance: a.balance })),
    invested: active.filter((a) => a.type === "investment").reduce((s, a) => s + Math.max(0, a.balance), 0),
    txs: rows as MVTx[],
    cards: active.filter((a) => a.type === "credit_card").map((a) => ({ id: a.id, name: a.name, dueDay: a.dueDay })),
    invoices,
    // Conta fixa que já terminou não entra no custo de agora.
    recurrences: recs.filter((r) => !r.endDate || r.endDate >= today),
    loans: active.filter((a) => a.type === "loan").map((a) => ({ name: a.name, balance: a.balance, installmentsLeft: a.installmentsLeft })),
  });
  return { ...view, lastSync };
}
