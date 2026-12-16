import { addDays, addMonthsToMonth, formatDate, formatMonth, monthOf } from "./dates";
import { formatMoney } from "./money";
import { normalizeDescription } from "./import";
import { parseInstallment, type InstallmentPlan, type Projection } from "./planning";

export type InsightTx = {
  id: string;
  accountId: string;
  type: "income" | "expense";
  amount: number;
  date: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  fixed: boolean;
  recurrenceId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
  /** Veio do banco (extrato ou Open Finance) ou foi digitado. */
  imported: boolean;
};

export type Insight = {
  /** Chave estável: o mesmo alerta não reaparece depois de dispensado. */
  key: string;
  severity: "alert" | "warn" | "info";
  title: string;
  detail: string;
  href?: string;
};

export type InsightInput = {
  today: string;
  /** Despesas e receitas pagas dos últimos meses (sem transferências). */
  rows: InsightTx[];
  /** Contas a pagar em aberto. */
  bills: { date: string; amount: number; description: string }[];
  projection: Projection;
  plans: InstallmentPlan[];
  /** Saldo de hoje e o que entra e sai (contas e faturas) nos próximos dias. Sem isto, não há alerta de falta de saldo. */
  cashflow?: { cash: number; income: { date: string; amount: number }[]; out: { date: string; amount: number; description: string }[] };
};

const MIN_OVER = 10000; // R$ 100: abaixo disso a diferença não vira alerta

function merchant(description: string): string {
  return normalizeDescription(description).replace(/\s*\(?\d{1,2}\/\d{1,2}\)?\s*/g, " ").replace(/[\d*]+$/g, "").trim();
}

/** Mesma conta, mesmo dia, mesmo valor e mesma descrição, digitado e importado: provável lançamento em dobro. */
function duplicates(i: InsightInput): Insight[] {
  const since = addDays(i.today, -60);
  const groups = new Map<string, InsightTx[]>();
  for (const t of i.rows) {
    if (t.type !== "expense" || t.date < since || parseInstallment(t)) continue;
    const k = `${t.accountId}|${t.date}|${t.amount}|${normalizeDescription(t.description)}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const out: Insight[] = [];
  for (const g of groups.values()) {
    // Duas compras iguais vindas do banco são compras de verdade; só desconfia de digitado + importado.
    if (g.length < 2 || !g.some((t) => !t.imported)) continue;
    const t = g[0];
    out.push({
      key: `dup:${g.map((x) => x.id).sort()[0]}`, severity: "warn",
      title: `Possível lançamento em dobro: ${t.description}`,
      detail: `${g.length} lançamentos de ${formatMoney(t.amount)} em ${formatDate(t.date)} na mesma conta. Se for a mesma compra, exclua um deles.`,
      href: `/lancamentos?m=${monthOf(t.date)}&q=${encodeURIComponent(t.description.slice(0, 40))}`,
    });
  }
  return out;
}

/** Categoria que, no último mês completo, passou bem da média dos três meses anteriores. */
function aboveAverage(i: InsightInput): Insight[] {
  const last = addMonthsToMonth(monthOf(i.today), -1);
  const base = [2, 3, 4].map((n) => addMonthsToMonth(monthOf(i.today), -n));
  const by = new Map<string, { name: string; months: Map<string, number> }>();
  for (const t of i.rows) {
    if (t.type !== "expense" || !t.categoryId || parseInstallment(t)) continue;
    const c = by.get(t.categoryId) ?? { name: t.categoryName ?? "Categoria", months: new Map<string, number>() };
    c.months.set(monthOf(t.date), (c.months.get(monthOf(t.date)) ?? 0) + t.amount);
    by.set(t.categoryId, c);
  }
  const out: Insight[] = [];
  for (const [id, c] of by) {
    // Amostra mínima: gasto nos três meses de comparação.
    if (!base.every((m) => (c.months.get(m) ?? 0) > 0)) continue;
    const avg = Math.round(base.reduce((s, m) => s + c.months.get(m)!, 0) / base.length);
    const spent = c.months.get(last) ?? 0;
    if (spent - avg < MIN_OVER || spent < avg * 1.3) continue;
    out.push({
      key: `cat:${id}:${last}`, severity: "info",
      title: `${c.name}: ${formatMoney(spent)} em ${formatMonth(last, true)}, ${Math.round((spent / avg - 1) * 100)}% acima da média`,
      detail: `A média de ${base.map((m) => formatMonth(m, true)).reverse().join(", ")} foi ${formatMoney(avg)}. Parcelas não entram na conta.`,
      href: `/lancamentos?m=${last}&categoria=${id}`,
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

type Charge = { month: string; amount: number; fixed: boolean; date: string; description: string };

function monthlyCharges(i: InsightInput): Map<string, Charge[]> {
  const by = new Map<string, Charge[]>();
  for (const t of i.rows) {
    if (t.type !== "expense" || t.recurrenceId || parseInstallment(t)) continue;
    const k = `${t.accountId}|${merchant(t.description)}`;
    by.set(k, [...(by.get(k) ?? []), { month: monthOf(t.date), amount: t.amount, fixed: t.fixed, date: t.date, description: t.description }]);
  }
  return by;
}

/** Custo fixo que subiu em relação à cobrança anterior. */
function fixedIncreases(i: InsightInput): Insight[] {
  const current = monthOf(i.today);
  const out: Insight[] = [];
  for (const [k, list] of monthlyCharges(i)) {
    const fixed = list.filter((c) => c.fixed).sort((a, b) => a.date.localeCompare(b.date));
    // Uma cobrança por mês: duas no mesmo mês é outro assunto (dois planos, cobrança em dobro).
    if (fixed.length < 3 || new Set(fixed.map((c) => c.month)).size !== fixed.length) continue;
    const now = fixed[fixed.length - 1];
    const before = fixed[fixed.length - 2];
    if (now.month < addMonthsToMonth(current, -1)) continue;
    const diff = now.amount - before.amount;
    if (diff < 200 || diff < before.amount * 0.05) continue;
    out.push({
      key: `fix:${k}:${now.month}`, severity: "info",
      title: `${now.description} subiu ${formatMoney(diff)}`,
      detail: `Era ${formatMoney(before.amount)} em ${formatMonth(before.month, true)} e veio ${formatMoney(now.amount)} em ${formatMonth(now.month, true)} (${Math.round((diff / before.amount) * 100)}% a mais).`,
    });
  }
  return out;
}

/** Cobrança que se repete todo mês com valor parecido e ainda não está marcada como custo fixo. */
function subscriptionCandidates(i: InsightInput): Insight[] {
  const current = monthOf(i.today);
  const window = [1, 2, 3, 4].map((n) => addMonthsToMonth(current, -n));
  const out: Insight[] = [];
  for (const [k, list] of monthlyCharges(i)) {
    if (list.some((c) => c.fixed)) continue;
    const inWindow = list.filter((c) => window.includes(c.month));
    const months = new Set(inWindow.map((c) => c.month));
    if (months.size < 3 || inWindow.length !== months.size) continue;
    const amounts = inWindow.map((c) => c.amount);
    const max = Math.max(...amounts);
    const min = Math.min(...amounts);
    if (max - min > max * 0.1) continue;
    const sample = inWindow.sort((a, b) => b.date.localeCompare(a.date))[0];
    out.push({
      key: `sub:${k}`, severity: "info",
      title: `${sample.description} se repete todo mês`,
      detail: `Apareceu em ${months.size} dos últimos 4 meses por cerca de ${formatMoney(sample.amount)}. Se for assinatura ou mensalidade, marque como custo fixo para entrar no planejamento.`,
    });
  }
  return out;
}

/**
 * Contas vencendo juntas só importam quando o dinheiro não cobre: percorre os próximos 30 dias
 * (saldo de hoje + o que entra − contas e faturas) e avisa no primeiro dia em que o saldo fica negativo.
 * Contas que se repetem todo mês e cabem no saldo não geram alerta.
 */
function cashShortfall(i: InsightInput): Insight[] {
  const f = i.cashflow;
  if (!f) return [];
  const limit = addDays(i.today, 30);
  // Atrasadas contam como se vencessem hoje.
  const out = f.out.filter((o) => o.date <= limit).map((o) => ({ ...o, date: o.date < i.today ? i.today : o.date }));
  const days = [...new Set(out.map((o) => o.date))].sort();
  let worst: { date: string; balance: number } | null = null;
  for (const day of days) {
    // No mesmo dia, o que entra conta antes do que sai (salário e prestação no dia 15).
    const balance =
      f.cash +
      f.income.filter((x) => x.date <= day && x.date <= limit).reduce((s, x) => s + x.amount, 0) -
      out.filter((o) => o.date <= day).reduce((s, o) => s + o.amount, 0);
    if (balance < 0 && (!worst || balance < worst.balance)) worst = { date: day, balance };
  }
  if (!worst || -worst.balance < MIN_OVER) return [];
  const first = days.find((day) => day <= worst.date && f.cash + f.income.filter((x) => x.date <= day).reduce((s, x) => s + x.amount, 0) - out.filter((o) => o.date <= day).reduce((s, o) => s + o.amount, 0) < 0) ?? worst.date;
  const big = out.filter((o) => o.date <= worst.date).sort((a, b) => b.amount - a.amount).slice(0, 3);
  return [{
    key: `falta:${monthOf(first)}`, severity: "alert",
    title: `Pode faltar ${formatMoney(-worst.balance)} em ${formatDate(worst.date)}`,
    detail: `Somando o saldo de hoje e o que está previsto para entrar, as contas e faturas até esse dia passam do dinheiro disponível${first !== worst.date ? ` (o saldo fica negativo a partir de ${formatDate(first)})` : ""}. Maiores: ${big.map((o) => `${o.description} ${formatMoney(o.amount)}`).join(", ")}.`,
    href: `/contas-do-mes?m=${monthOf(first)}`,
  }];
}

function futureDeficit(i: InsightInput): Insight[] {
  if (!i.projection.assumptions.baseMonths.length) return [];
  const first = i.projection.months.slice(0, 6).find((m) => m.result < 0);
  if (!first) return [];
  return [{
    key: `def:${first.month}`, severity: "alert",
    title: `Previsão de faltar ${formatMoney(-first.result)} em ${formatMonth(first.month, true)}`,
    detail: `Pela projeção, as saídas passam das entradas nesse mês: receitas ${formatMoney(first.income)}, fixos ${formatMoney(first.fixed)}, parcelas ${formatMoney(first.installments)} e variáveis estimados ${formatMoney(first.variable)}.`,
    href: "/planejamento",
  }];
}

function endingInstallments(i: InsightInput): Insight[] {
  const current = monthOf(i.today);
  const soon = i.plans.filter((p) => p.lastMonth === current || p.lastMonth === addMonthsToMonth(current, 1));
  if (!soon.length) return [];
  const total = soon.reduce((s, p) => s + p.amount, 0);
  return [{
    key: `end:${soon.map((p) => `${p.description}|${p.lastMonth}`).sort().join(";").slice(0, 200)}`, severity: "info",
    title: `${soon.length} ${soon.length === 1 ? "parcelamento termina" : "parcelamentos terminam"} até ${formatMonth(addMonthsToMonth(current, 1), true)}`,
    detail: `Liberam ${formatMoney(total)} por mês: ${soon.slice(0, 4).map((p) => p.description).join(", ")}${soon.length > 4 ? "…" : ""}. O valor só fica livre no mês seguinte à última parcela.`,
    href: "/planejamento",
  }];
}

const ORDER = { alert: 0, warn: 1, info: 2 } as const;

/** Alertas por regras simples, cada um com valor, período e base de comparação. */
export function buildInsights(input: InsightInput, dismissed: Set<string> = new Set()): Insight[] {
  return [
    ...futureDeficit(input), ...duplicates(input), ...cashShortfall(input), ...endingInstallments(input),
    ...fixedIncreases(input), ...aboveAverage(input), ...subscriptionCandidates(input),
  ]
    .filter((x) => !dismissed.has(x.key))
    .sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
