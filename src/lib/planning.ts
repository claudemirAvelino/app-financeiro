import { addMonthsToMonth, monthOf } from "./dates";
import { occurrencesBetween } from "./recurrence";
import type { Frequency } from "@/db/schema";

export type PlanTx = {
  id: string;
  accountId: string;
  accountName: string;
  type: "income" | "expense";
  /** Valor já sem a parte que outras pessoas devem (gastos divididos). */
  amount: number;
  date: string;
  description: string;
  categoryId: string | null;
  fixed: boolean;
  recurrenceId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
};

export type PlanRecurrence = {
  type: "income" | "expense";
  amount: number;
  frequency: Frequency;
  startDate: string;
  endDate: string | null;
  categoryId: string | null;
  accountId: string;
  description: string;
};

/** Parcela "n de m", pelos campos do lançamento ou pelo texto do extrato ("03/10", "(4/4)"). */
export function parseInstallment(t: Pick<PlanTx, "description" | "installmentNumber" | "installmentTotal">) {
  if (t.installmentTotal && t.installmentTotal > 1 && t.installmentNumber) {
    return { n: t.installmentNumber, m: t.installmentTotal, base: t.description.replace(/\s*\(?\d{1,2}\/\d{1,2}\)?\s*/g, " ").trim() };
  }
  const match = /(^|[^\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(t.description);
  if (!match) return null;
  const n = Number(match[2]);
  const m = Number(match[3]);
  if (m < 2 || n < 1 || n > m) return null;
  return { n, m, base: t.description.replace(/\s*\(?\d{1,2}\/\d{1,2}\)?\s*/g, " ").trim() };
}

export type ExpenseClass = "recurring" | "fixed" | "temporary" | "variable";

/** Conta fixa cadastrada, custo fixo (assinatura, seguro), parcelamento (temporário) ou gasto variável. */
export function classifyExpense(t: PlanTx): ExpenseClass {
  if (t.recurrenceId) return "recurring";
  if (t.fixed) return "fixed";
  if (parseInstallment(t)) return "temporary";
  return "variable";
}

export type MonthBreakdown = { month: string; income: number; fixed: number; temporary: number; variable: number; result: number; savingsRate: number | null };

/** Receita, custos fixos, parcelas e variáveis de cada mês, com a sobra e a taxa de poupança. */
export function monthlyBreakdown(rows: PlanTx[], months: string[]): MonthBreakdown[] {
  return months.map((month) => {
    const out = { month, income: 0, fixed: 0, temporary: 0, variable: 0, result: 0, savingsRate: null as number | null };
    for (const t of rows) {
      if (monthOf(t.date) !== month) continue;
      if (t.type === "income") out.income += t.amount;
      else {
        const c = classifyExpense(t);
        if (c === "temporary") out.temporary += t.amount;
        else if (c === "variable") out.variable += t.amount;
        else out.fixed += t.amount;
      }
    }
    out.result = out.income - out.fixed - out.temporary - out.variable;
    out.savingsRate = out.income > 0 ? out.result / out.income : null;
    return out;
  });
}

export type InstallmentPlan = {
  description: string;
  accountName: string;
  amount: number;
  total: number;
  /** Parcelas que ainda vão cair depois do mês atual. */
  remaining: number;
  /** Mês da última parcela. */
  lastMonth: string;
  /** Mês em que o valor deixa de pesar. */
  freeFrom: string;
};

/**
 * Parcelamentos em andamento: junta as parcelas já lançadas e completa as que o banco ainda não
 * informou (uma por mês até a última). Custos fixos parcelados (seguro que renova) ficam de fora.
 */
export function installmentPlans(rows: PlanTx[], currentMonth: string): { plans: InstallmentPlan[]; byMonth: Map<string, number> } {
  type Group = { tx: PlanTx; m: number; base: string; seen: Map<number, string> };
  const buckets = new Map<string, Group[]>();
  for (const t of rows) {
    if (t.type !== "expense" || t.fixed || t.recurrenceId) continue;
    const p = parseInstallment(t);
    if (!p) continue;
    const key = `${t.accountId}|${p.base.toLowerCase()}|${p.m}`;
    const list = buckets.get(key) ?? [];
    buckets.set(key, list);
    // A primeira parcela costuma levar os centavos do arredondamento: valor quase igual é a mesma compra.
    // Mesmo número de parcela repetido é outra compra na mesma loja.
    let g = list.find((x) => Math.abs(x.tx.amount - t.amount) <= p.m && !x.seen.has(p.n));
    if (!g) list.push((g = { tx: t, m: p.m, base: p.base, seen: new Map<number, string>() }));
    else if (p.n > Math.max(...g.seen.keys())) g.tx = t;
    g.seen.set(p.n, monthOf(t.date));
  }
  const groups = [...buckets.values()].flat();
  const plans: InstallmentPlan[] = [];
  const byMonth = new Map<string, number>();
  for (const g of groups) {
    const lastSeen = Math.max(...g.seen.keys());
    const lastSeenMonth = g.seen.get(lastSeen)!;
    // Sem parcela recente o parcelamento já terminou ou deixou de ser informado.
    if (lastSeenMonth < addMonthsToMonth(currentMonth, -1)) continue;
    const monthOfN = (n: number) => g.seen.get(n) ?? addMonthsToMonth(lastSeenMonth, n - lastSeen);
    let remaining = 0;
    for (let n = 1; n <= g.m; n++) {
      const month = monthOfN(n);
      if (month <= currentMonth) continue;
      remaining++;
      byMonth.set(month, (byMonth.get(month) ?? 0) + g.tx.amount);
    }
    const lastMonth = monthOfN(g.m);
    if (lastMonth < currentMonth) continue;
    plans.push({
      description: g.base, accountName: g.tx.accountName, amount: g.tx.amount, total: g.m, remaining,
      lastMonth, freeFrom: addMonthsToMonth(lastMonth, 1),
    });
  }
  plans.sort((a, b) => a.lastMonth.localeCompare(b.lastMonth) || b.amount - a.amount);
  return { plans, byMonth };
}

const sameAmount = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.02;

export type Projection = {
  /** incomeConfirmed e fixedConfirmed vêm das contas fixas cadastradas; o resto de income e fixed é estimativa pela média. */
  months: { month: string; income: number; incomeConfirmed: number; fixed: number; fixedConfirmed: number; installments: number; variable: number; result: number; accumulated: number }[];
  assumptions: { otherIncome: number; fixedCosts: number; variable: number; baseMonths: string[]; skipped: string[] };
};

/**
 * Projeção dos próximos meses: contas fixas cadastradas (receitas e despesas) pelo calendário,
 * parcelas pelo que falta de cada parcelamento, e o resto pela média dos últimos meses completos.
 * O que já está coberto por uma conta fixa cadastrada não entra de novo na média.
 */
export function project(rows: PlanTx[], recs: PlanRecurrence[], currentMonth: string, horizon = 12, baseSize = 3): Projection {
  // Base: os últimos meses completos com movimento. Mês com receita muito acima do normal (venda de bem,
  // empréstimo, dinheiro que só passou pela conta) fica de fora para não distorcer a média.
  const incomeBy = new Map<string, number>();
  const withData = new Set<string>();
  for (const t of rows) {
    const m = monthOf(t.date);
    if (m >= currentMonth) continue;
    withData.add(m);
    if (t.type === "income") incomeBy.set(m, (incomeBy.get(m) ?? 0) + t.amount);
  }
  const complete = [...withData].sort();
  const sorted = complete.map((m) => incomeBy.get(m) ?? 0).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  const atypical = complete.length > baseSize ? complete.filter((m) => median > 0 && (incomeBy.get(m) ?? 0) > 2 * median) : [];
  const baseMonths = complete.filter((m) => !atypical.includes(m)).slice(-baseSize);
  const skipped = atypical.filter((m) => baseMonths.length > 0 && m > baseMonths[0]);
  const divisor = Math.max(1, baseMonths.length);
  const covered = (t: PlanTx) =>
    recs.some((r) => r.type === t.type && ((r.categoryId && r.categoryId === t.categoryId) || (r.accountId === t.accountId && sameAmount(r.amount, t.amount))));
  let otherIncome = 0;
  let fixedCosts = 0;
  let variable = 0;
  for (const t of rows) {
    if (!baseMonths.includes(monthOf(t.date)) || t.recurrenceId || covered(t)) continue;
    if (t.type === "income") otherIncome += t.amount;
    else {
      const c = classifyExpense(t);
      if (c === "fixed") fixedCosts += t.amount;
      else if (c === "variable") variable += t.amount;
    }
  }
  otherIncome = Math.round(otherIncome / divisor);
  fixedCosts = Math.round(fixedCosts / divisor);
  variable = Math.round(variable / divisor);
  const { byMonth } = installmentPlans(rows, currentMonth);
  let accumulated = 0;
  const months = Array.from({ length: horizon }, (_, i) => {
    const month = addMonthsToMonth(currentMonth, i + 1);
    let income = otherIncome;
    let fixed = fixedCosts;
    let incomeConfirmed = 0;
    let fixedConfirmed = 0;
    for (const r of recs) {
      const until = r.endDate && r.endDate < `${month}-31` ? r.endDate : `${month}-31`;
      const n = occurrencesBetween(r.startDate, r.frequency, null, until).filter((d) => monthOf(d) === month).length;
      if (r.type === "income") incomeConfirmed += n * r.amount;
      else fixedConfirmed += n * r.amount;
    }
    income += incomeConfirmed;
    fixed += fixedConfirmed;
    const installments = byMonth.get(month) ?? 0;
    const result = income - fixed - installments - variable;
    accumulated += result;
    return { month, income, incomeConfirmed, fixed, fixedConfirmed, installments, variable, result, accumulated };
  });
  return { months, assumptions: { otherIncome, fixedCosts, variable, baseMonths, skipped } };
}
