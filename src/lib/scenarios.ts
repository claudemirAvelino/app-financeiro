import type { ScenarioItem } from "@/db/schema";
import { addMonthsToMonth } from "./dates";

/** Parcela fixa da tabela Price. Taxa mensal em centésimos de ponto percentual (150 = 1,5% ao mês). */
export function pricePayment(principal: number, rateBpsMonth: number, n: number): number {
  if (n <= 0) return 0;
  const i = rateBpsMonth / 10000;
  if (i === 0) return Math.round(principal / n);
  return Math.round((principal * i) / (1 - Math.pow(1 + i, -n)));
}

/** Total pago e juros de um financiamento Price. */
export function financingCost(principal: number, rateBpsMonth: number, n: number) {
  const payment = pricePayment(principal, rateBpsMonth, n);
  return { payment, total: payment * n, interest: payment * n - principal };
}

/** Divide o total em n parcelas sem perder centavos (a sobra vai na primeira). */
function parts(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === 0 ? total - base * (n - 1) : base));
}

/** Efeito de um item em cada mês: positivo = entra dinheiro, negativo = sai. */
export function itemDeltas(item: ScenarioItem, months: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (m: string, v: number) => { if (months.includes(m) && v) out.set(m, (out.get(m) ?? 0) + v); };
  if (item.kind === "once") add(item.month, item.amount);
  else if (item.kind === "monthly") {
    for (const m of months) {
      if (m < item.start) continue;
      if (item.months !== null && m >= addMonthsToMonth(item.start, item.months)) continue;
      add(m, item.amount);
    }
  } else if (item.kind === "installments") {
    parts(item.total, Math.max(1, item.n)).forEach((v, i) => add(addMonthsToMonth(item.start, i), -v));
  } else {
    const financed = Math.max(0, item.principal - item.down);
    const payment = pricePayment(financed, item.rateBpsMonth, item.n);
    add(item.start, -item.down);
    for (let i = 1; i <= item.n; i++) add(addMonthsToMonth(item.start, i), -payment);
  }
  return out;
}

export type BaseMonth = { month: string; result: number; income: number };
export type ComparedMonth = {
  month: string;
  base: number;
  delta: number;
  simulated: number;
  baseBalance: number;
  simulatedBalance: number;
  /** Parte da renda comprometida pelo que o cenário acrescenta de saída (0 a 1; null sem renda). */
  commitment: number | null;
};
export type Comparison = {
  months: ComparedMonth[];
  totalImpact: number;
  minBase: { month: string; balance: number } | null;
  minSimulated: { month: string; balance: number } | null;
  /** Primeiro mês em que o saldo simulado fica negativo. */
  firstDeficit: string | null;
  baseFirstDeficit: string | null;
};

/** Compara a projeção base com a projeção somada aos itens dos cenários. Não grava nada. */
export function compareScenario(base: BaseMonth[], items: ScenarioItem[], startBalance: number): Comparison {
  const months = base.map((b) => b.month);
  const deltas = new Map<string, number>();
  for (const it of items) for (const [m, v] of itemDeltas(it, months)) deltas.set(m, (deltas.get(m) ?? 0) + v);
  let bb = startBalance;
  let sb = startBalance;
  const out: ComparedMonth[] = base.map((b) => {
    const delta = deltas.get(b.month) ?? 0;
    bb += b.result;
    sb += b.result + delta;
    return {
      month: b.month, base: b.result, delta, simulated: b.result + delta, baseBalance: bb, simulatedBalance: sb,
      commitment: b.income > 0 && delta < 0 ? -delta / b.income : b.income > 0 ? 0 : null,
    };
  });
  const min = (key: "baseBalance" | "simulatedBalance") =>
    out.length ? out.reduce((a, m) => (m[key] < a.balance ? { month: m.month, balance: m[key] } : a), { month: out[0].month, balance: out[0][key] }) : null;
  return {
    months: out,
    totalImpact: out.reduce((s, m) => s + m.delta, 0),
    minBase: min("baseBalance"),
    minSimulated: min("simulatedBalance"),
    firstDeficit: out.find((m) => m.simulatedBalance < 0)?.month ?? null,
    baseFirstDeficit: out.find((m) => m.baseBalance < 0)?.month ?? null,
  };
}

/** Quantas horas de trabalho custa um valor, dada a renda líquida mensal e as horas trabalhadas no mês. */
export function hoursOfWork(amount: number, monthlyIncome: number, monthlyHours: number): number | null {
  if (monthlyIncome <= 0 || monthlyHours <= 0) return null;
  return amount / (monthlyIncome / monthlyHours);
}

export function describeItem(item: ScenarioItem): string {
  if (item.kind === "financing") {
    const c = financingCost(Math.max(0, item.principal - item.down), item.rateBpsMonth, item.n);
    return `${item.n}× de ${(c.payment / 100).toFixed(2).replace(".", ",")} · juros ${(item.rateBpsMonth / 100).toFixed(2).replace(".", ",")}% ao mês`;
  }
  if (item.kind === "installments") return `${item.n}× sem juros`;
  if (item.kind === "monthly") return item.months === null ? "todo mês, sem prazo" : `por ${item.months} ${item.months === 1 ? "mês" : "meses"}`;
  return "valor único";
}
