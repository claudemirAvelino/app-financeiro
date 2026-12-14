import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { accounts, apiKeys, budgets, categories, centers, goals, recurrences, rules, splits, transactions, users } from "@/db/schema";
import { addMonthsToMonth, monthEnd, monthOf, monthStart, todayISO } from "./dates";
import { occurrencesBetween } from "./recurrence";
import { invoiceMonthFor } from "./cards";
import { CASH_TYPES } from "./accountTypes";
import { settleInParts } from "./settle";

export type AccountWithBalance = typeof accounts.$inferSelect & { balance: number };

export async function getAccounts(householdId: string): Promise<AccountWithBalance[]> {
  // Atenção: nas subconsultas a coluna vai como "accounts"."id" por extenso. Numa consulta de
  // uma tabela só o Drizzle omite o nome da tabela, e `id` sozinho seria lido como t.id.
  const rows = await db
    .select({
      account: accounts,
      own: sql<string>`coalesce((select sum(case when t.type = 'income' then t.amount else -t.amount end)
        from transactions t where t.account_id = "accounts"."id" and t.paid), 0)`,
      incoming: sql<string>`coalesce((select sum(t.amount)
        from transactions t where t.to_account_id = "accounts"."id" and t.paid), 0)`,
    })
    .from(accounts)
    .where(eq(accounts.householdId, householdId))
    .orderBy(asc(accounts.archived), asc(accounts.createdAt));
  return rows.map((r) => ({
    ...r.account,
    balance: r.account.initialBalance + Number(r.own) + Number(r.incoming),
  }));
}

export async function getCategories(householdId: string) {
  return db
    .select()
    .from(categories)
    .where(eq(categories.householdId, householdId))
    .orderBy(asc(categories.kind), asc(categories.name));
}

/**
 * Gera os lançamentos das contas fixas até o fim do mês que vem + 1.
 * É chamado a cada carregamento; quase sempre não há nada a fazer.
 */
export async function materializeRecurrences(householdId: string): Promise<void> {
  const horizon = monthEnd(addMonthsToMonth(monthOf(todayISO()), 2));
  const pending = await db
    .select({ rec: recurrences, account: accounts })
    .from(recurrences)
    .innerJoin(accounts, eq(accounts.id, recurrences.accountId))
    .where(
      and(
        eq(recurrences.householdId, householdId),
        eq(recurrences.active, true),
        or(isNull(recurrences.generatedUntil), lt(recurrences.generatedUntil, horizon)),
      ),
    );
  for (const { rec, account } of pending) {
    const until = rec.endDate && rec.endDate < horizon ? rec.endDate : horizon;
    const dates = occurrencesBetween(rec.startDate, rec.frequency, rec.generatedUntil, until);
    const isCard = account.type === "credit_card";
    await db.transaction(async (tx) => {
      // Só gera se ninguém avançou esta recorrência ao mesmo tempo.
      const claimed = await tx
        .update(recurrences)
        .set({ generatedUntil: horizon })
        .where(
          and(
            eq(recurrences.id, rec.id),
            rec.generatedUntil === null
              ? isNull(recurrences.generatedUntil)
              : eq(recurrences.generatedUntil, rec.generatedUntil),
          ),
        )
        .returning({ id: recurrences.id });
      if (claimed.length === 0 || dates.length === 0) return;
      await tx.insert(transactions).values(
        dates.map((date) => ({
          householdId,
          accountId: rec.accountId,
          categoryId: rec.categoryId,
          type: rec.type,
          amount: rec.amount,
          date,
          description: rec.description,
          paymentInfo: rec.paymentInfo,
          paid: isCard,
          bill: !isCard,
          invoiceMonth: isCard
            ? invoiceMonthFor(date, account.closingDay ?? 1, account.dueDay ?? 10)
            : null,
          recurrenceId: rec.id,
        })),
      );
    });
  }
  if (pending.length > 0) await settleInParts(householdId);
}

export type TxFilters = {
  from?: string;
  to?: string;
  accountId?: string;
  categoryId?: string;
  type?: "income" | "expense" | "transfer";
  status?: "paid" | "pending";
  q?: string;
  invoice?: { accountId: string; month: string };
  billsOnly?: boolean;
  limit?: number;
  offset?: number;
  installmentsOnly?: boolean;
  centerId?: string;
  /**
   * Custo do mês ("AAAA-MM"), pelo que sai das contas: despesas das contas do dia a dia com data no mês
   * e lançamentos do cartão (compras e estornos) das faturas que vencem no mês. Ignora from/to.
   */
  costMonth?: string;
  /** Só lançamentos ligados a uma conta fixa (previsões e pagamentos que a quitaram). */
  recurringOnly?: boolean;
};

const toAccount = alias(accounts, "to_account");

export async function listTransactions(householdId: string, f: TxFilters = {}) {
  const conds = [eq(transactions.householdId, householdId)];
  if (f.costMonth) {
    conds.push(
      or(
        and(inArray(accounts.type, CASH_TYPES), eq(transactions.type, "expense"), gte(transactions.date, monthStart(f.costMonth)), lte(transactions.date, monthEnd(f.costMonth))),
        and(eq(accounts.type, "credit_card"), eq(transactions.invoiceMonth, f.costMonth), inArray(transactions.type, ["expense", "income"])),
      )!,
    );
  } else {
    if (f.from) conds.push(gte(transactions.date, f.from));
    if (f.to) conds.push(lte(transactions.date, f.to));
  }
  if (f.accountId) {
    conds.push(or(eq(transactions.accountId, f.accountId), eq(transactions.toAccountId, f.accountId))!);
  }
  if (f.categoryId) conds.push(eq(transactions.categoryId, f.categoryId));
  if (f.type) conds.push(eq(transactions.type, f.type));
  if (f.status) conds.push(eq(transactions.paid, f.status === "paid"));
  if (f.q) conds.push(ilike(transactions.description, `%${f.q.replace(/[%_\\]/g, "\\$&")}%`));
  if (f.installmentsOnly) conds.push(sql`${transactions.installmentGroup} is not null`);
  if (f.billsOnly) conds.push(eq(transactions.bill, true));
  if (f.recurringOnly) conds.push(sql`${transactions.recurrenceId} is not null`);
  if (f.centerId) conds.push(eq(transactions.centerId, f.centerId));
  if (f.invoice) {
    conds.push(eq(transactions.invoiceMonth, f.invoice.month));
    conds.push(
      or(eq(transactions.accountId, f.invoice.accountId), eq(transactions.toAccountId, f.invoice.accountId))!,
    );
  }
  return db
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      date: transactions.date,
      description: transactions.description,
      notes: transactions.notes,
      paymentInfo: transactions.paymentInfo,
      paid: transactions.paid,
      bill: transactions.bill,
      invoiceMonth: transactions.invoiceMonth,
      installmentGroup: transactions.installmentGroup,
      installmentNumber: transactions.installmentNumber,
      installmentTotal: transactions.installmentTotal,
      recurrenceId: transactions.recurrenceId,
      accountId: transactions.accountId,
      toAccountId: transactions.toAccountId,
      categoryId: transactions.categoryId,
      accountName: accounts.name,
      accountType: accounts.type,
      toAccountName: toAccount.name,
      categoryName: categories.name,
      categoryColor: categories.color,
      centerId: transactions.centerId,
      centerName: centers.name,
      // Divisão com outras pessoas: quantas partes e quantas ainda não foram pagas.
      splitCount: sql<number>`(select count(*)::int from splits s where s.transaction_id = "transactions"."id")`,
      splitOpen: sql<number>`(select count(*)::int from splits s where s.transaction_id = "transactions"."id" and not s.paid)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(toAccount, eq(toAccount.id, transactions.toAccountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(centers, eq(centers.id, transactions.centerId))
    .where(and(...conds))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id))
    .limit(f.limit ?? 1000)
    .offset(f.offset ?? 0);
}

export type TxRow = Awaited<ReturnType<typeof listTransactions>>[number];

/** Totais de receita e despesa (pagos e pendentes) de um mês. */
/** Lançamentos em conta de vale não entram em receita nem despesa: é verba, não dinheiro. */
const NOT_BENEFIT = sql`${transactions.accountId} not in (select a.id from accounts a where a.type = 'benefit')`;

export async function monthTotals(householdId: string, month: string) {
  return periodTotals(householdId, monthStart(month), monthEnd(month));
}

export async function periodTotals(householdId: string, from: string, to: string) {
  const rows = await db
    .select({
      type: transactions.type,
      paid: transactions.paid,
      total: sql<string>`sum(${transactions.amount})`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.householdId, householdId),
        ne(transactions.type, "transfer"),
        NOT_BENEFIT,
        gte(transactions.date, from),
        lte(transactions.date, to),
      ),
    )
    .groupBy(transactions.type, transactions.paid);
  const out = { income: 0, expense: 0, incomePending: 0, expensePending: 0 };
  for (const r of rows) {
    const v = Number(r.total);
    if (r.type === "income") {
      out.income += v;
      if (!r.paid) out.incomePending += v;
    } else {
      out.expense += v;
      if (!r.paid) out.expensePending += v;
    }
  }
  return out;
}

export async function expensesByCategory(householdId: string, month: string) {
  return periodExpensesByCategory(householdId, monthStart(month), monthEnd(month));
}

export async function periodExpensesByCategory(householdId: string, from: string, to: string) {
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      name: categories.name,
      color: categories.color,
      total: sql<string>`sum(${transactions.amount})`,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(transactions.householdId, householdId),
        eq(transactions.type, "expense"),
        gte(transactions.date, from),
        lte(transactions.date, to),
      ),
    )
    .groupBy(transactions.categoryId, categories.name, categories.color);
  return rows
    .map((r) => ({
      categoryId: r.categoryId,
      name: r.name ?? "Sem categoria",
      color: r.color ?? "#94a3b8",
      total: Number(r.total),
    }))
    .sort((a, b) => b.total - a.total);
}

/** Receita x despesa dos últimos `n` meses terminando em `month`. */
export async function monthlyHistory(householdId: string, month: string, n = 6) {
  const first = addMonthsToMonth(month, -(n - 1));
  const rows = await db
    .select({
      month: sql<string>`to_char(${transactions.date}, 'YYYY-MM')`,
      type: transactions.type,
      total: sql<string>`sum(${transactions.amount})`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.householdId, householdId),
        ne(transactions.type, "transfer"),
        NOT_BENEFIT,
        gte(transactions.date, monthStart(first)),
        lte(transactions.date, monthEnd(month)),
      ),
    )
    .groupBy(sql`1`, transactions.type);
  return Array.from({ length: n }, (_, i) => {
    const m = addMonthsToMonth(first, i);
    const get = (t: string) => Number(rows.find((r) => r.month === m && r.type === t)?.total ?? 0);
    return { month: m, income: get("income"), expense: get("expense") };
  });
}

export async function getCenters(householdId: string) {
  return db.select().from(centers).where(eq(centers.householdId, householdId)).orderBy(asc(centers.done), asc(centers.kind), asc(centers.name));
}

export async function getBudgets(householdId: string) {
  return db.select().from(budgets).where(eq(budgets.householdId, householdId));
}

export async function getGoals(householdId: string) {
  return db.select().from(goals).where(eq(goals.householdId, householdId)).orderBy(asc(goals.createdAt));
}

export async function getRules(householdId: string) {
  return db
    .select({ id: rules.id, pattern: rules.pattern, categoryId: rules.categoryId, categoryName: categories.name, fixed: rules.fixed, fixedInstallments: rules.fixedInstallments })
    .from(rules)
    .innerJoin(categories, eq(categories.id, rules.categoryId))
    .where(eq(rules.householdId, householdId))
    .orderBy(asc(rules.pattern));
}

export async function getRecurrences(householdId: string) {
  return db
    .select({
      id: recurrences.id,
      type: recurrences.type,
      amount: recurrences.amount,
      description: recurrences.description,
      paymentInfo: recurrences.paymentInfo,
      matchPattern: recurrences.matchPattern,
      variable: recurrences.variable,
      accountId: recurrences.accountId,
      frequency: recurrences.frequency,
      startDate: recurrences.startDate,
      endDate: recurrences.endDate,
      categoryId: recurrences.categoryId,
      accountName: accounts.name,
      categoryName: categories.name,
    })
    .from(recurrences)
    .innerJoin(accounts, eq(accounts.id, recurrences.accountId))
    .leftJoin(categories, eq(categories.id, recurrences.categoryId))
    .where(and(eq(recurrences.householdId, householdId), eq(recurrences.active, true)))
    .orderBy(asc(recurrences.description));
}

export async function getMembers(householdId: string) {
  return db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.householdId, householdId))
    .orderBy(asc(users.createdAt));
}

/** Total de compras e de pagamentos de cada fatura (cartão x mês). */
export async function invoiceTotals(householdId: string, opts: { accountId?: string; month?: string } = {}) {
  const conds = [eq(transactions.householdId, householdId), sql`${transactions.invoiceMonth} is not null`];
  if (opts.month) conds.push(eq(transactions.invoiceMonth, opts.month));
  const rows = await db
    .select({
      cardId: sql<string>`case when ${transactions.type} = 'transfer' then ${transactions.toAccountId} else ${transactions.accountId} end`,
      month: transactions.invoiceMonth,
      total: sql<string>`sum(case when ${transactions.type} = 'expense' then ${transactions.amount} when ${transactions.type} = 'income' then -${transactions.amount} else 0 end)`,
      paid: sql<string>`sum(case when ${transactions.type} = 'transfer' and ${transactions.paid} then ${transactions.amount} else 0 end)`,
    })
    .from(transactions)
    .where(and(...conds))
    .groupBy(sql`1`, transactions.invoiceMonth);
  return rows
    .filter((r) => !opts.accountId || r.cardId === opts.accountId)
    .map((r) => ({ cardId: r.cardId, month: r.month!, total: Number(r.total), paid: Number(r.paid) }));
}

export async function getApiKeys(householdId: string) {
  return db
    .select({ id: apiKeys.id, name: apiKeys.name, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt, scopes: apiKeys.scopes, expiresAt: apiKeys.expiresAt })
    .from(apiKeys)
    .where(eq(apiKeys.householdId, householdId))
    .orderBy(asc(apiKeys.createdAt));
}

/** Partes de gastos divididos, com os dados do lançamento de origem. */
export async function getSplits(householdId: string) {
  return db
    .select({
      id: splits.id,
      person: splits.person,
      amount: splits.amount,
      paid: splits.paid,
      paidAt: splits.paidAt,
      transactionId: transactions.id,
      description: transactions.description,
      date: transactions.date,
      total: transactions.amount,
    })
    .from(splits)
    .innerJoin(transactions, eq(transactions.id, splits.transactionId))
    .where(eq(splits.householdId, householdId))
    .orderBy(asc(splits.person), desc(transactions.date));
}

/** Custos fixos cobrados no cartão (assinaturas, seguros…) que caem nas faturas do mês. */
export async function fixedCardCosts(householdId: string, month: string) {
  return db
    .select({
      id: transactions.id, description: transactions.description, amount: transactions.amount, date: transactions.date,
      card: accounts.name, category: categories.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(transactions.householdId, householdId),
        eq(transactions.fixed, true),
        eq(transactions.type, "expense"),
        eq(accounts.type, "credit_card"),
        eq(transactions.invoiceMonth, month),
      ),
    )
    .orderBy(desc(transactions.amount));
}
