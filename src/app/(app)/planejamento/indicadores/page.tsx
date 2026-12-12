import Link from "next/link";
import { netWorth } from "@/lib/accountTypes";
import { requireUser } from "@/lib/auth";
import { formatMonth } from "@/lib/dates";
import { indicators, type Indicator } from "@/lib/indicators";
import { formatMoney } from "@/lib/money";
import { planning } from "@/lib/planningData";
import { getAccounts } from "@/lib/queries";

export const metadata = { title: "Indicadores" };

function show(i: Indicator): string {
  if (i.value === null) return "—";
  if (i.unit === "money") return formatMoney(i.value);
  if (i.unit === "percent") return `${(i.value * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return `${i.value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${i.value >= 2 || i.value < 1 ? "meses" : "mês"}`;
}

export default async function IndicatorsPage() {
  const user = await requireUser();
  const [plan, accounts] = await Promise.all([planning(user.householdId, { history: 13 }), getAccounts(user.householdId)]);
  const { baseMonths, skipped } = plan.projection.assumptions;
  const complete = plan.breakdown.filter((b) => b.month !== plan.current && (b.income || b.fixed || b.variable || b.temporary));
  const base = complete.filter((b) => baseMonths.includes(b.month));
  const nw = netWorth(accounts.filter((a) => !a.archived));
  const list = indicators({
    base, oldest: complete.find((b) => b.fixed > 0 && !skipped.includes(b.month)) ?? null,
    cash: nw.cash, invested: nw.invested, assets: nw.assets, debts: nw.debts,
  });
  return (
    <>
      <p className="mb-3 text-xs text-muted">
        Período de referência: {base.length ? base.map((b) => formatMonth(b.month, true)).join(", ") : "ainda sem mês completo"}.
        {skipped.length > 0 && ` ${skipped.map((m) => formatMonth(m, true)).join(", ")} ficou de fora por ter receita muito acima do normal (receita extraordinária).`}{" "}
        Patrimônio: posição de hoje (<Link href="/patrimonio" className="font-medium text-primary">ver evolução</Link>).
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((i) => (
          <li key={i.key} className="card">
            <p className="text-xs text-muted">{i.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{show(i)}</p>
            <p className="mt-2 text-xs text-muted">{i.value === null ? i.missing : i.formula}</p>
          </li>
        ))}
        <li className="card">
          <p className="text-xs text-muted">Patrimônio líquido</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${nw.net < 0 ? "text-expense" : ""}`}>{formatMoney(nw.net)}</p>
          <p className="mt-2 text-xs text-muted">
            Tudo o que você tem ({formatMoney(nw.total)}) menos tudo o que deve ({formatMoney(nw.debts)}). Cada conta entra uma única vez.
          </p>
        </li>
      </ul>
      <p className="mt-4 text-xs text-muted">
        Não calculados por falta de dados confiáveis: gastos essenciais x supérfluos (depende de classificar cada categoria) e
        inflação pessoal (exige comparar os mesmos itens ao longo do tempo; aumento de gasto não é aumento de preço).
      </p>
    </>
  );
}
