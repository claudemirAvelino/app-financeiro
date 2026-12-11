import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { writeGrantScope, type McpAuth } from "@/lib/mcpAuth";
import { draftStatus, getDraft, prepareDraft, transactionDraftInput } from "@/lib/mcpDrafts";
import { isISODate, isMonth, monthEnd, monthStart, todayISO } from "@/lib/dates";
import {
  fixedCardCosts, getAccounts, getBudgets, getCategories, getGoals, getRecurrences,
  invoiceTotals, listTransactions, periodExpensesByCategory, periodTotals,
} from "@/lib/queries";

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const date = z.string().refine(isISODate).describe("Data no formato AAAA-MM-DD.");
const period = z.object({ from: date, to: date }).strict().refine(({ from, to }) => from <= to);
const pageSize = 100;

async function read(load: () => Promise<Record<string, unknown>>) {
  try {
    const data = { currency: "BRL", unit: "centavos", ...await load() };
    return { ...("error" in data && { isError: true }), structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] };
  } catch {
    return {
      isError: true,
      content: [{ type: "text" as const, text: "Não foi possível consultar os dados. Confira o intervalo e tente novamente." }],
    };
  }
}

async function summary(householdId: string, from: string, to: string) {
  const [totals, categories] = await Promise.all([
    periodTotals(householdId, from, to), periodExpensesByCategory(householdId, from, to),
  ]);
  return {
    from, to, totals, categories,
    netCents: totals.income - totals.expense,
    recordedAsPaid: {
      income: totals.income - totals.incomePending,
      expense: totals.expense - totals.expensePending,
    },
    dateBasis: "data do lançamento",
    includesPending: true,
    projection: false,
  };
}

export function createFinanceMcp(auth: McpAuth) {
  const { householdId } = auth;
  const server = new McpServer({ name: "meu-financeiro", version: "1.0.0" });

  server.registerTool("finance_context", {
    title: "Contas, saldos, categorias, custos fixos, orçamentos e metas",
    description: "Consulta as contas bancárias, cartões, saldos atuais, recorrências cadastradas, categorias, limites de orçamento e metas da família autorizada.",
    inputSchema: z.object({}).strict(), annotations,
  }, () => read(async () => {
    const [accounts, categories, recurrences, budgets, goals] = await Promise.all([
      getAccounts(householdId), getCategories(householdId), getRecurrences(householdId),
      getBudgets(householdId), getGoals(householdId),
    ]);
    return {
      today: todayISO(),
      accounts: accounts.map(a => ({
        id: a.id, name: a.name, type: a.type, balanceCents: a.balance, archived: a.archived,
        closingDay: a.closingDay, dueDay: a.dueDay, creditLimitCents: a.creditLimit,
      })),
      categories: categories.map(c => ({ id: c.id, name: c.name, kind: c.kind })),
      recurrences: recurrences.map(r => ({
        description: r.description, type: r.type, amountCents: r.amount, frequency: r.frequency,
        startDate: r.startDate, endDate: r.endDate, account: r.accountName, category: r.categoryName,
      })),
      budgets: budgets.map(b => ({ categoryId: b.categoryId, amountCents: b.amount })),
      goals: goals.map(g => ({ name: g.name, targetCents: g.targetAmount, savedCents: g.savedAmount, deadline: g.deadline })),
    };
  }));

  server.registerTool("finance_transactions", {
    title: "Consultar lançamentos e parcelas",
    description: "Lista receitas, despesas e transferências no período inclusivo, com filtros opcionais. Use nextOffset para buscar outra página e finance_period para totais completos.",
    inputSchema: period.safeExtend({
      accountId: z.uuid().optional(), categoryId: z.uuid().optional(),
      type: z.enum(["income", "expense", "transfer"]).optional(),
      status: z.enum(["paid", "pending"]).optional(),
      installmentsOnly: z.boolean().optional(),
      offset: z.number().int().min(0).max(100_000).optional(),
    }),
    annotations,
  }, (filters) => read(async () => {
    const rows = await listTransactions(householdId, { ...filters, limit: pageSize + 1 });
    return {
      ...filters,
      truncated: rows.length > pageSize,
      nextOffset: rows.length > pageSize ? (filters.offset ?? 0) + pageSize : null,
      transactions: rows.slice(0, pageSize).map(t => ({
        id: t.id, date: t.date, type: t.type, amountCents: t.amount, description: t.description,
        paid: t.paid, bill: t.bill, account: t.accountName, toAccount: t.toAccountName, category: t.categoryName,
        invoiceMonth: t.invoiceMonth, installmentNumber: t.installmentNumber, installmentTotal: t.installmentTotal,
      })),
    };
  }));

  server.registerTool("finance_period", {
    title: "Consolidado financeiro por período",
    description: "Calcula receitas, despesas, valores marcados como pagos, pendências, resultado e gastos por categoria no intervalo inclusivo. Transferências ficam fora desses totais.",
    inputSchema: period, annotations,
  }, ({ from, to }) => read(() => summary(householdId, from, to)));

  server.registerTool("finance_month", {
    title: "Resumo mensal, faturas e custos fixos do cartão",
    description: "Apresenta o consolidado do mês informado, os valores de faturas e pagamentos e os custos fixos registrados no cartão. Use o mês de vencimento para a fatura.",
    inputSchema: z.object({ month: z.string().refine(isMonth).describe("AAAA-MM") }).strict(), annotations,
  }, ({ month }) => read(async () => {
    const [totals, invoices, fixed, accounts] = await Promise.all([
      summary(householdId, monthStart(month), monthEnd(month)),
      invoiceTotals(householdId, { month }), fixedCardCosts(householdId, month), getAccounts(householdId),
    ]);
    const cards = new Map(accounts.filter(a => a.type === "credit_card").map(a => [a.id, a.name]));
    return {
      ...totals, month,
      invoices: invoices.filter(i => cards.has(i.cardId)).map(i => ({
        cardId: i.cardId, card: cards.get(i.cardId), month: i.month,
        totalCents: i.total, paidCents: i.paid, remainingCents: i.total - i.paid,
      })),
      fixedCardCosts: fixed.map(({ amount, ...row }) => ({ ...row, amountCents: amount })),
    };
  }));

  if (auth.grantedScope === writeGrantScope) {
    server.registerTool("finance_prepare_transaction", {
      title: "Preparar lançamento para aprovação",
      description: "Prepara uma receita ou despesa simples. Envie ao usuário o link approvalUrl para revisar e aprovar no Meu Financeiro. O lançamento só existe depois que finance_transaction_status retornar approved.",
      inputSchema: transactionDraftInput,
      annotations: { ...annotations, readOnlyHint: false },
    }, input => read(() => prepareDraft(auth, input)));

    server.registerTool("finance_transaction_status", {
      title: "Verificar aprovação do lançamento",
      description: "Confira se uma prévia desta conexão está pendente, expirada ou se foi aprovada e gravada.",
      inputSchema: z.object({ id: z.uuid() }).strict(),
      annotations,
    }, ({ id }) => read(async () => {
      const draft = await getDraft(id, auth, auth.grantId);
      return draft ? draftStatus(draft) : { error: "Prévia indisponível para esta conexão." };
    }));
  }

  return server;
}
