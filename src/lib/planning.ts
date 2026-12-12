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
  const groups = new Map<string, { tx: PlanTx; m: number; base: string; seen: Map<number, string> }>();
  for (const t of rows) {
    if (t.type !== "expense" || t.fixed || t.recurrenceId) continue;
    const p = parseInstallment(t);
    if (!p) continue;
    const key = `${t.accountId}|${p.base.toLowerCase()}|${t.amount}|${p.m}`;
    const g = groups.get(key) ?? { tx: t, m: p.m, base: p.base, seen: new Map<number, string>() };
    g.seen.set(p.n, monthOf(t.date));
    groups.set(key, g);
  }
  const plans: InstallmentPlan[] = [];
  const byMonth = new Map<string, number>();
  for (const g of groups.values()) {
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
  months: { month: string; income: number; fixed: number; installments: number; variable: number; result: number; accumulated: number }[];
  assumptions: { otherIncome: number; fixedCosts: number; variable: number; baseMonths: string[] };
};

/**
 * Projeção dos próximos meses: contas fixas cadastradas (receitas e despesas) pelo calendário,
 * parcelas pelo que falta de cada parcelamento, e o resto pela média dos últimos meses completos.
 * O que já está coberto por uma conta fixa cadastrada não entra de novo na média.
 */
export function project(rows: PlanTx[], recs: PlanRecurrence[], currentMonth: string, horizon = 12, baseSize = 3): Projection {
  const baseMonths = Array.from({ length: baseSize }, (_, i) => addMonthsToMonth(currentMonth, -(baseSize - i)));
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
  otherIncome = Math.round(otherIncome / baseSize);
  fixedCosts = Math.round(fixedCosts / baseSize);
  variable = Math.round(variable / baseSize);
  const { byMonth } = installmentPlans(rows, currentMonth);
  let accumulated = 0;
  const months = Array.from({ length: horizon }, (_, i) => {
    const month = addMonthsToMonth(currentMonth, i + 1);
    let income = otherIncome;
    let fixed = fixedCosts;
    for (const r of recs) {
      const until = r.endDate && r.endDate < `${month}-31` ? r.endDate : `${month}-31`;
      const n = occurrencesBetween(r.startDate, r.frequency, null, until).filter((d) => monthOf(d) === month).length;
      if (r.type === "income") income += n * r.amount;
      else fixed += n * r.amount;
    }
    const installments = byMonth.get(month) ?? 0;
    const result = income - fixed - installments - variable;
    accumulated += result;
    return { month, income, fixed, installments, variable, result, accumulated };
  });
  return { months, assumptions: { otherIncome, fixedCosts, variable, baseMonths } };
}
