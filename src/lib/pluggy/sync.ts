import "server-only";
import { and, desc, eq, inArray, gte, isNotNull, isNull, like, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { accounts, bankConnections, transactions, users } from "@/db/schema";
import { addDays, todayISO } from "@/lib/dates";
import { looksLikeInstallment, normalizeDescription } from "@/lib/import";
import { getCategories, getRules } from "@/lib/queries";
import { CASH_TYPES, investmentMove } from "@/lib/accountTypes";
import { pairOwnTransfers } from "@/lib/ownTransfers";
import { snapshotBalances } from "@/lib/wealth";
import { settleBills } from "@/lib/settle";
import { applySplitRules } from "@/lib/splitRules";
import { fetchAccounts, fetchBills, fetchInvestments, fetchItem, fetchLoans, type PluggyInvestment, type PluggyLoan, fetchTransactions, refreshItem, type PluggyItem } from "./client";
import { PAYMENT_HASH_PREFIX, PENDING_HASH_PREFIX, billForPayment, billRefs, mapAccount, mapTransaction, toCents, txDate } from "./map";

type Connection = typeof bankConnections.$inferSelect;

const HISTORY_DAYS = 90;
const PENDING_WINDOW_DAYS = 60;
/** Situações em que o banco exige que a pessoa refaça a conexão. */
export const NEEDS_RECONNECT = ["LOGIN_ERROR", "WAITING_USER_INPUT", "WAITING_USER_ACTION"];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sugere categoria pelas regras da família e, na falta, pelo histórico de lançamentos iguais. */
async function categorizer(householdId: string) {
  const [history, rules, categories] = await Promise.all([
    db
      .select({ description: transactions.description, categoryId: transactions.categoryId, type: transactions.type })
      .from(transactions)
      .where(and(eq(transactions.householdId, householdId), isNotNull(transactions.categoryId)))
      .orderBy(desc(transactions.createdAt))
      .limit(3000),
    getRules(householdId),
    getCategories(householdId),
  ]);
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const byDescription = new Map<string, string>();
  for (const h of history) {
    const k = `${h.type}|${normalizeDescription(h.description)}`;
    if (!byDescription.has(k)) byDescription.set(k, h.categoryId!);
  }
  const normRules = rules.map((r) => ({ pattern: normalizeDescription(r.pattern), categoryId: r.categoryId, fixed: r.fixed, always: r.fixedInstallments }));
  return (type: "income" | "expense", description: string): { categoryId: string | null; fixed: boolean } => {
    const nd = normalizeDescription(description);
    const rule = normRules.find((x) => nd.includes(x.pattern) && kindOf.get(x.categoryId) === type);
    // Parcelamento é custo temporário, a não ser que a regra diga o contrário (seguro que renova).
    const fixed = !!rule?.fixed && (rule.always || !looksLikeInstallment(description));
    return { categoryId: rule?.categoryId ?? byDescription.get(`${type}|${nd}`) ?? null, fixed };
  };
}

/**
 * Junta o pagamento de fatura visto no cartão com a saída de mesmo valor na conta corrente,
 * transformando os dois em uma transferência conta → cartão (para não contar a despesa duas vezes).
 */
export async function matchCardPayments(householdId: string): Promise<number> {
  const payments = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.householdId, householdId), like(transactions.importHash, `${PAYMENT_HASH_PREFIX}%`)));
  let matched = 0;
  for (const p of payments) {
    const [debit] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(
        and(
          eq(transactions.householdId, householdId),
          eq(transactions.type, "expense"),
          eq(transactions.amount, p.amount),
          inArray(accounts.type, CASH_TYPES),
          like(transactions.importHash, "pluggy:%"),
          gte(transactions.date, addDays(p.date, -4)),
          lte(transactions.date, addDays(p.date, 4)),
        ),
      )
      .orderBy(sql`abs(${transactions.date}::date - ${p.date}::date)`)
      .limit(1);
    if (!debit) {
      // Pagamento que já tinha virado transferência e voltou numa nova leitura do histórico: é repetido.
      const [done] = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.householdId, householdId),
            eq(transactions.type, "transfer"),
            eq(transactions.toAccountId, p.accountId),
            eq(transactions.amount, p.amount),
            gte(transactions.date, addDays(p.date, -4)),
            lte(transactions.date, addDays(p.date, 4)),
          ),
        )
        .limit(1);
      if (done) await db.delete(transactions).where(eq(transactions.id, p.id));
      continue;
    }
    await db.transaction(async (tx) => {
      await tx
        .update(transactions)
        .set({ type: "transfer", toAccountId: p.accountId, invoiceMonth: p.invoiceMonth, categoryId: null, bill: false })
        .where(eq(transactions.id, debit.id));
      await tx.delete(transactions).where(eq(transactions.id, p.id));
    });
    matched++;
  }
  return matched;
}

/**
 * Transferências entre contas da própria família chegam do banco como uma despesa e uma receita.
 * Aqui viram uma transferência só (ou movimentação interna, na mesma conta), para não inflar os totais.
 */
export async function matchOwnTransfers(householdId: string): Promise<number> {
  const [rows, people] = await Promise.all([
    db
      .select({
        id: transactions.id, accountId: transactions.accountId, type: transactions.type, amount: transactions.amount,
        date: transactions.date, description: transactions.description, importHash: transactions.importHash,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(
        and(
          eq(transactions.householdId, householdId),
          ne(transactions.type, "transfer"),
          inArray(accounts.type, CASH_TYPES),
          eq(transactions.paid, true),
          eq(transactions.bill, false),
          like(transactions.importHash, "pluggy:%"),
        ),
      ),
    db.select({ name: users.name }).from(users).where(eq(users.householdId, householdId)),
  ]);
  const hashOf = new Map(rows.map((r) => [r.id, r.importHash]));
  const { between, internal } = pairOwnTransfers(
    rows.map((r) => ({ ...r, type: r.type as "income" | "expense" })),
    people.map((p) => p.name),
  );
  for (const m of between) {
    await db.transaction(async (tx) => {
      await tx
        .update(transactions)
        .set({ type: "transfer", toAccountId: m.toAccountId, categoryId: null, mergedHash: hashOf.get(m.incomeId) })
        .where(eq(transactions.id, m.expenseId));
      await tx.delete(transactions).where(eq(transactions.id, m.incomeId));
    });
  }
  for (const id of internal) {
    await db
      .update(transactions)
      .set({ type: "transfer", toAccountId: sql`${transactions.accountId}`, categoryId: null })
      .where(eq(transactions.id, id));
  }
  return between.length + internal.length / 2;
}

/** Cria (uma vez) a conta de patrimônio ligada à conexão e devolve o id. */
async function wealthAccount(conn: Connection, key: string, type: "investment" | "loan", name: string): Promise<string | null> {
  await db
    .insert(accounts)
    .values({ householdId: conn.householdId, pluggyAccountId: key, connectionId: conn.id, type, name: name.slice(0, 60), initialBalance: 0 })
    .onConflictDoNothing({ target: accounts.pluggyAccountId });
  const [row] = await db.select({ id: accounts.id, householdId: accounts.householdId }).from(accounts).where(eq(accounts.pluggyAccountId, key));
  return row && row.householdId === conn.householdId ? row.id : null;
}

/**
 * Investimentos e dívidas que o banco informa viram contas de patrimônio, com o saldo do banco.
 * Aplicações e resgates do extrato passam a ser transferências entre a conta e o investimento,
 * para não contarem como despesa nem receita.
 */
async function syncWealth(conn: Connection, bank: string, investments: PluggyInvestment[], loans: PluggyLoan[]) {
  const out: { id: string; isCard: boolean; balance: number }[] = [];
  const active = investments.filter((i) => i.status !== "TOTAL_WITHDRAWAL");
  const invested = active.reduce((sum, i) => sum + Math.round((i.balance ?? 0) * 100), 0);
  const key = `inv:${conn.itemId}`;
  const [existing] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.pluggyAccountId, key));
  if (invested > 0 || existing) {
    const id = await wealthAccount(conn, key, "investment", `${bank} · Investimentos`);
    if (id) {
      const moves = await db
        .select({ id: transactions.id, accountId: transactions.accountId, type: transactions.type, description: transactions.description })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(
          and(
            eq(accounts.connectionId, conn.id),
            inArray(accounts.type, CASH_TYPES),
            ne(transactions.type, "transfer"),
            like(transactions.importHash, "pluggy:%"),
          ),
        );
      for (const m of moves) {
        const move = investmentMove(normalizeDescription(m.description));
        if (move === "apply" && m.type === "expense") {
          await db.update(transactions).set({ type: "transfer", toAccountId: id, categoryId: null, bill: false }).where(eq(transactions.id, m.id));
        } else if (move === "redeem" && m.type === "income") {
          await db
            .update(transactions)
            .set({ type: "transfer", accountId: id, toAccountId: m.accountId, categoryId: null, bill: false })
            .where(eq(transactions.id, m.id));
        }
      }
      const main = [...active].sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))[0];
      if (main?.rate && main.rateType) {
        await db.update(accounts).set({ rateLabel: `${String(main.rate).replace(".", ",")}% do ${main.rateType}` }).where(eq(accounts.id, id));
      }
      out.push({ id, isCard: false, balance: invested });
    }
  }
  for (const l of loans) {
    const owed = l.payments?.contractOutstandingBalance;
    if (owed === null || owed === undefined) continue;
    const loanKey = `loan:${l.id}`;
    const [known] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.pluggyAccountId, loanKey));
    // Limite de conta sem uso não é dívida.
    if (!owed && !known) continue;
    const id = await wealthAccount(conn, loanKey, "loan", `${bank} · ${l.productName || "Empréstimo"}`);
    if (!id) continue;
    const monthly = l.installments?.typeContractRemaining !== "DAY";
    await db
      .update(accounts)
      .set({
        rateBps: l.CET ? Math.round(l.CET * 10000) : null,
        rateLabel: l.CET ? `${(l.CET * 100).toFixed(1).replace(".", ",")}% ao ano (CET)` : null,
        endsOn: l.dueDate ? txDate(l.dueDate) : null,
        installmentsLeft: monthly ? (l.installments?.dueInstallments ?? l.installments?.contractRemainingNumber ?? null) : null,
      })
      .where(eq(accounts.id, id));
    out.push({ id, isCard: false, balance: -Math.round(Math.abs(owed) * 100) });
  }
  return out;
}

export type SyncResult = {
  imported: number;
  newAccounts: number;
  /** Transferências entre contas próprias reconhecidas nesta sincronização. */
  ownTransfers: number;
  status: string;
  /** O que o banco informou de cada conta nesta sincronização (para conferência). */
  /** Empréstimos e financiamentos que o banco informou (sem número de contrato). */
  loans: unknown[];
  /** Investimentos que o banco informou (caixinhas, CDB, fundos…). */
  investments: unknown[];
  remote: {
    name: string;
    type: string;
    bankBalance: number;
    fetched: number;
    withBill?: number;
    unbilled?: { status: string; count: number; from: string; to: string; debit: number; credit: number }[];
    closingDay?: number | null;
    dueDay?: number | null;
    bills?: { due: string; closing: string | null; total: number }[];
  }[];
};

export async function syncConnection(conn: Connection, opts: { refresh?: boolean; userId?: string } = {}): Promise<SyncResult> {
  const hid = conn.householdId;
  try {
    let item: PluggyItem = await fetchItem(conn.itemId);
    const stale = !item.lastUpdatedAt || Date.now() - new Date(item.lastUpdatedAt).getTime() > 60 * 60 * 1000;
    if (opts.refresh && stale && item.status !== "UPDATING" && !NEEDS_RECONNECT.includes(item.status)) {
      // Nem todo banco/plano aceita atualização sob demanda; se recusar, seguimos com o que já existe.
      try {
        item = await refreshItem(conn.itemId);
      } catch {}
    }
    for (let i = 0; i < 15 && item.status === "UPDATING"; i++) {
      await wait(3000);
      item = await fetchItem(conn.itemId);
    }

    const suggest = await categorizer(hid);
    const merged = new Set(
      (
        await db
          .select({ hash: transactions.mergedHash })
          .from(transactions)
          .where(and(eq(transactions.householdId, hid), isNotNull(transactions.mergedHash)))
      ).map((r) => r.hash!),
    );
    const remote = await fetchAccounts(conn.itemId);
    let imported = 0;
    let newAccounts = 0;
    const synced: { id: string; isCard: boolean; balance: number }[] = [];
    const report: SyncResult["remote"] = [];
    for (const ra of remote) {
      let [local] = await db.select().from(accounts).where(eq(accounts.pluggyAccountId, ra.id));
      if (local && local.householdId !== hid) continue;
      let isNew = false;
      if (!local) {
        // Duas sincronizações podem chegar juntas (tela + aviso do Pluggy): só uma cria a conta.
        const created = await db
          .insert(accounts)
          .values({ householdId: hid, pluggyAccountId: ra.id, connectionId: conn.id, ...mapAccount(ra, conn.connectorName) })
          .onConflictDoNothing({ target: accounts.pluggyAccountId })
          .returning();
        isNew = created.length > 0;
        [local] = isNew ? created : await db.select().from(accounts).where(eq(accounts.pluggyAccountId, ra.id));
        if (!local || local.householdId !== hid) continue;
        if (isNew) newAccounts++;
      } else if (local.connectionId !== conn.id) {
        await db.update(accounts).set({ connectionId: conn.id }).where(eq(accounts.id, local.id));
      }
      if (local.archived) continue;

      // Primeira vez: histórico recente. Depois: só o que o Pluggy registrou desde a última sincronização
      // (assim um lançamento que a pessoa apagou no app não volta).
      // No cartão a leitura é sempre por data (últimos 60 dias em diante), para trazer de novo todos os
      // pendentes e perceber quando um deles foi faturado ou cancelado.
      const isCard = local.type === "credit_card";
      const cardFrom = addDays(todayISO(), -PENDING_WINDOW_DAYS);
      const filter =
        isNew || !conn.lastSyncAt
          ? { dateFrom: addDays(todayISO(), -HISTORY_DAYS) }
          : isCard
            ? { dateFrom: cardFrom }
            : { createdAtFrom: new Date(conn.lastSyncAt.getTime() - 24 * 60 * 60 * 1000).toISOString() };
      const values = [];
      const fetched = await fetchTransactions(ra.id, filter);
      if (isCard) {
        // Pendentes já gravados: os que foram faturados trocam de marca (mantendo categoria e edições);
        // os que sumiram do banco (cancelados ou relançados com outro id) saem.
        const posted = new Set(fetched.filter((t) => t.status !== "PENDING").map((t) => t.id));
        const stillPending = new Set(fetched.filter((t) => t.status === "PENDING").map((t) => t.id));
        const old = await db
          .select({ id: transactions.id, hash: transactions.importHash, date: transactions.date })
          .from(transactions)
          .where(and(eq(transactions.accountId, local.id), like(transactions.importHash, `${PENDING_HASH_PREFIX}%`)));
        for (const o of old) {
          const pid = o.hash!.slice(PENDING_HASH_PREFIX.length);
          if (posted.has(pid)) {
            await db
              .update(transactions)
              .set({ importHash: `pluggy:${pid}` })
              .where(eq(transactions.id, o.id))
              .catch(() => db.delete(transactions).where(eq(transactions.id, o.id)));
          } else if (!stillPending.has(pid) && o.date >= cardFrom) {
            await db.delete(transactions).where(eq(transactions.id, o.id));
          }
        }
      }
      const rawBills = isCard ? await fetchBills(ra.id) : [];
      const bills = billRefs(rawBills);
      if (isCard) {
        // Dias de fechamento e vencimento conforme a fatura mais recente do banco.
        const last = [...rawBills].sort((a, b) => b.dueDate.localeCompare(a.dueDate))[0];
        const dueIso = last?.dueDate ?? ra.creditData?.balanceDueDate;
        const closeIso = last?.billClosingDate ?? ra.creditData?.balanceCloseDate;
        const dueDay = dueIso ? Number(txDate(dueIso).slice(8, 10)) : local.dueDay;
        const closingDay = closeIso ? Number(txDate(closeIso).slice(8, 10)) : local.closingDay;
        if (dueDay !== local.dueDay || closingDay !== local.closingDay) {
          [local] = await db.update(accounts).set({ dueDay, closingDay }).where(eq(accounts.id, local.id)).returning();
        }
      }
      report.push({
        name: local.name,
        type: local.type,
        bankBalance: ra.balance,
        fetched: fetched.length,
        ...(isCard && {
          withBill: fetched.filter((t) => t.creditCardMetadata?.billId).length,
          unbilled: ["PENDING", "POSTED"].map((status) => {
            const list = fetched.filter((t) => !t.creditCardMetadata?.billId && (t.status ?? "POSTED") === status);
            const dates = list.map((t) => txDate(t.date)).sort();
            const sum = (type: string) => Math.round(list.filter((t) => t.type === type).reduce((a, t) => a + Math.abs(t.amount), 0) * 100) / 100;
            return { status, count: list.length, from: dates[0] ?? "", to: dates[dates.length - 1] ?? "", debit: sum("DEBIT"), credit: sum("CREDIT") };
          }),
          closingDay: local.closingDay,
          dueDay: local.dueDay,
          bills: rawBills
            .map((b) => ({ due: txDate(b.dueDate), closing: b.billClosingDate ? txDate(b.billClosingDate) : null, total: b.totalAmount }))
            .sort((a, b) => b.due.localeCompare(a.due))
            .slice(0, 6),
        }),
      });
      for (const t of fetched) {
        const m = mapTransaction(t, local, bills);
        if (!m) continue;
        const hint = suggest(m.type, m.description);
        values.push({
          householdId: hid,
          accountId: local.id,
          type: m.type,
          amount: m.amount,
          date: m.date,
          description: m.description,
          categoryId: m.cardPayment ? null : hint.categoryId,
          fixed: !m.cardPayment && hint.fixed,
          paid: true,
          invoiceMonth: m.invoiceMonth,
          importHash: m.importHash,
          createdBy: opts.userId ?? null,
        });
      }
      // O que já foi absorvido por uma transferência entre contas não entra de novo.
      const fresh = values.filter((v) => !merged.has(v.importHash));
      for (let i = 0; i < fresh.length; i += 500) {
        const rows = await db
          .insert(transactions)
          .values(fresh.slice(i, i + 500))
          .onConflictDoNothing({ target: [transactions.householdId, transactions.importHash] })
          .returning({ id: transactions.id });
        imported += rows.length;
      }
      if (isCard) {
        // Corrige a fatura dos lançamentos que já estavam no app (o banco pode informar a fatura depois).
        const byMonth = new Map<string, string[]>();
        for (const v of values) {
          if (!v.invoiceMonth) continue;
          byMonth.set(v.invoiceMonth, [...(byMonth.get(v.invoiceMonth) ?? []), v.importHash]);
        }
        for (const [month, hashes] of byMonth) {
          for (let i = 0; i < hashes.length; i += 500) {
            await db
              .update(transactions)
              .set({ invoiceMonth: month })
              .where(
                and(
                  eq(transactions.householdId, hid),
                  inArray(transactions.importHash, hashes.slice(i, i + 500)),
                  ne(transactions.invoiceMonth, month),
                ),
              );
          }
        }
        // Pagamentos que já viraram transferência: a fatura quitada é a de vencimento mais próximo.
        const paid = await db
          .select({ id: transactions.id, date: transactions.date, invoiceMonth: transactions.invoiceMonth })
          .from(transactions)
          .where(and(eq(transactions.householdId, hid), eq(transactions.type, "transfer"), eq(transactions.toAccountId, local.id)));
        for (const p of paid) {
          const month = billForPayment(p.date, bills);
          if (month && month !== p.invoiceMonth) await db.update(transactions).set({ invoiceMonth: month }).where(eq(transactions.id, p.id));
        }
      }
      synced.push({ id: local.id, isCard: local.type === "credit_card", balance: Math.sign(ra.balance) * toCents(ra.balance) });
    }
    await matchCardPayments(hid);
    await settleBills(hid);
    const [rawInvestments, rawLoans] = await Promise.all([fetchInvestments(conn.itemId), fetchLoans(conn.itemId)]);
    // Nome do banco para as contas de patrimônio: o da primeira conta da conexão, sem o prefixo do agregador.
    const [firstAccount] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.connectionId, conn.id)).orderBy(accounts.createdAt).limit(1);
    const prefix = `${conn.connectorName} · `;
    const viaAggregator = /pluggy/i.test(conn.connectorName) && firstAccount?.name.startsWith(prefix);
    const bankName = (viaAggregator ? firstAccount!.name.slice(prefix.length) : conn.connectorName).slice(0, 28).trim();
    synced.push(...(await syncWealth(conn, bankName, rawInvestments, rawLoans)));
    const ownTransfers = await matchOwnTransfers(hid);
    // Divisões automáticas (ex.: assinatura rachada) e o Pix de quem paga a parte dele.
    await applySplitRules(hid).catch(() => undefined);

    // Ancora o saldo no que o banco informa: o saldo inicial absorve tudo o que ficou fora do histórico importado.
    // No cartão, o saldo do banco é dívida, por isso entra negativo.
    for (const a of synced) {
      const [{ net }] = await db
        .select({
          net: sql<string>`coalesce(sum(case
            when ${transactions.accountId} = ${a.id} and ${transactions.toAccountId} = ${a.id} then 0
            when ${transactions.accountId} = ${a.id} and ${transactions.type} = 'income' then ${transactions.amount}
            when ${transactions.accountId} = ${a.id} then -${transactions.amount}
            else ${transactions.amount} end), 0)`,
        })
        .from(transactions)
        .where(and(eq(transactions.paid, true), sql`(${transactions.accountId} = ${a.id} or ${transactions.toAccountId} = ${a.id})`));
      const target = a.isCard ? -Math.abs(a.balance) : a.balance;
      await db.update(accounts).set({ initialBalance: target - Number(net) }).where(eq(accounts.id, a.id));
    }

    const lastError = NEEDS_RECONNECT.includes(item.status)
      ? "O banco pediu uma nova autorização. Toque em Reconectar."
      : item.status === "OUTDATED"
        ? (item.error?.message ?? "A última atualização no banco falhou; os dados podem estar atrasados.")
        : null;
    await db
      .update(bankConnections)
      .set({ status: item.status, lastSyncAt: new Date(), lastError, connectorName: item.connector?.name ?? conn.connectorName })
      .where(eq(bankConnections.id, conn.id));
    await snapshotBalances(hid);
    const loans = rawLoans.map((l) => ({
      product: l.productName,
      kind: l.kind,
      contractAmount: l.contractAmount,
      contractDate: l.contractDate,
      firstDue: l.firstInstallmentDueDate,
      lastDue: l.dueDate,
      amortization: l.amortizationScheduled,
      cet: l.CET,
      rates: l.interestRates,
      installments: l.installments,
      outstanding: l.payments?.contractOutstandingBalance ?? null,
      lastPayments: [...(l.payments?.releases ?? [])]
        .sort((a, b) => String(b.paidDate).localeCompare(String(a.paidDate)))
        .slice(0, 8)
        .map((r) => ({ date: r.paidDate, amount: r.paidAmount })),
    }));
    const investments = rawInvestments.map((i) => ({
      name: i.name, type: i.type, subtype: i.subtype, balance: i.balance, invested: i.amountOriginal ?? i.amount,
      profit: i.amountProfit, since: i.date, due: i.dueDate, rate: i.rate, rateType: i.rateType, status: i.status,
    }));
    return { imported, newAccounts, ownTransfers, status: item.status, remote: report, loans, investments };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erro ao sincronizar.";
    await db
      .update(bankConnections)
      .set({ lastError: message.slice(0, 300) })
      .where(eq(bankConnections.id, conn.id));
    throw e;
  }
}

/** Sincroniza em segundo plano as conexões da família que não são atualizadas há mais de 6 horas. */
export async function syncStaleConnections(householdId: string): Promise<void> {
  const limit = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const stale = await db
    .select()
    .from(bankConnections)
    .where(
      and(
        eq(bankConnections.householdId, householdId),
        notInArray(bankConnections.status, NEEDS_RECONNECT),
        or(isNull(bankConnections.lastSyncAt), lt(bankConnections.lastSyncAt, limit)),
      ),
    );
  for (const conn of stale) {
    try {
      await syncConnection(conn);
    } catch {}
  }
}
