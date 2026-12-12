import { formatMonth } from "@/lib/dates";
import type { MonthBreakdown } from "./planning";

export type Indicator = {
  key: string;
  label: string;
  /** Valor pronto para exibir: dinheiro (centavos), percentual (0 a 1) ou meses. */
  value: number | null;
  unit: "money" | "percent" | "months";
  formula: string;
  /** Por que não deu para calcular, quando value é null. */
  missing?: string;
};

export type IndicatorInput = {
  /** Meses completos usados como base (já sem os meses atípicos). */
  base: MonthBreakdown[];
  /** Mês completo mais antigo disponível, para medir a variação dos custos fixos. */
  oldest: MonthBreakdown | null;
  cash: number;
  invested: number;
  assets: number;
  debts: number;
};

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);

/** Indicadores do período base, cada um com a fórmula usada. */
export function indicators(i: IndicatorInput): Indicator[] {
  const n = i.base.length;
  const none = "Ainda não há mês completo com lançamentos.";
  const income = avg(i.base.map((b) => b.income));
  const fixed = avg(i.base.map((b) => b.fixed));
  const temporary = avg(i.base.map((b) => b.temporary));
  const variable = avg(i.base.map((b) => b.variable));
  const cost = fixed + temporary + variable;
  const period = n ? `média de ${n} ${n === 1 ? "mês" : "meses"}` : "";
  const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
  const latest = i.base[n - 1];
  return [
    { key: "cost", label: "Custo de vida", unit: "money", value: n ? cost : null, missing: none,
      formula: `Custos fixos + parcelas + gastos variáveis (${period}). Transferências entre contas próprias e a parte de terceiros nos gastos divididos ficam de fora.` },
    { key: "breakeven", label: "Ponto de equilíbrio", unit: "money", value: n ? cost : null, missing: none,
      formula: "Renda mensal mínima para não faltar dinheiro: igual ao custo de vida. Abaixo disso o mês fecha no vermelho." },
    { key: "savings", label: "Taxa de poupança", unit: "percent", value: n ? ratio(income - cost, income) : null, missing: n ? "Sem receita no período." : none,
      formula: `(Receitas − custo de vida) ÷ receitas (${period}). Negativa quando se gasta mais do que entra.` },
    { key: "commitment", label: "Comprometimento da renda", unit: "percent", value: n ? ratio(fixed + temporary, income) : null, missing: n ? "Sem receita no período." : none,
      formula: `(Custos fixos + parcelas) ÷ receitas (${period}). É a parte da renda que já tem destino antes do mês começar.` },
    { key: "installments", label: "Renda tomada por parcelas", unit: "percent", value: n ? ratio(temporary, income) : null, missing: n ? "Sem receita no período." : none,
      formula: `Parcelas ÷ receitas (${period}). Quanto menor, mais espaço para assumir uma parcela nova.` },
    { key: "runway", label: "Autonomia das reservas", unit: "months", value: n && cost > 0 ? (i.cash + i.invested) / cost : null, missing: n ? "Sem custo de vida no período." : none,
      formula: "(Saldo em contas + investimentos) ÷ custo de vida. Por quantos meses dá para viver sem nenhuma renda. Bens não entram." },
    { key: "debt", label: "Endividamento", unit: "percent", value: ratio(i.debts, i.cash + i.invested + i.assets), missing: "Cadastre contas, investimentos ou bens para comparar.",
      formula: "Dívidas ÷ tudo o que você tem (contas, investimentos e bens). Acima de 100% as dívidas superam o patrimônio." },
    { key: "debtIncome", label: "Dívida em meses de renda", unit: "months", value: n && income > 0 ? i.debts / income : null, missing: n ? "Sem receita no período." : none,
      formula: `Dívidas ÷ receita mensal (${period}). Quantos meses de renda inteira seriam precisos para quitar tudo.` },
    { key: "fixedChange", label: "Variação dos custos fixos", unit: "percent",
      value: latest && i.oldest && i.oldest.month !== latest.month && i.oldest.fixed > 0 ? latest.fixed / i.oldest.fixed - 1 : null,
      missing: "Precisa de pelo menos dois meses completos com custos fixos.",
      formula: latest && i.oldest ? `Custos fixos de ${formatMonth(latest.month, true)} comparados com ${formatMonth(i.oldest.month, true)}. Mede aumento de gasto, não de preço.` : "Custos fixos do mês mais recente comparados com o mais antigo disponível." },
  ];
}
