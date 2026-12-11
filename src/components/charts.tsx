import Link from "next/link";
import { formatMoney } from "@/lib/money";
import { formatMonth } from "@/lib/dates";

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

/** Teto "redondo" (1, 2, 2,5 ou 5 × 10ⁿ) para o eixo, em reais. */
function niceMax(value: number): number {
  if (value <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const f = value / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

type MonthPoint = { month: string; income: number; expense: number };

/** Colunas agrupadas: receitas x despesas por mês. */
export function MonthlyBars({ data }: { data: MonthPoint[] }) {
  const max = niceMax(Math.max(...data.flatMap((d) => [d.income, d.expense])) / 100);
  const ticks = [1, 0.75, 0.5, 0.25, 0];
  return (
    <figure>
      <div className="mb-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-series-1" />Receitas</span>
        <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-series-2" />Despesas</span>
      </div>
      <div className="flex gap-2">
        <div className="flex h-44 flex-col justify-between text-right text-[10px] leading-none text-muted tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="-translate-y-1/2 last:translate-y-1/2">{compact.format(max * t)}</span>
          ))}
        </div>
        <div className="relative h-44 flex-1">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-grid" style={{ bottom: `${t * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex">
            {data.map((d) => (
              <div
                key={d.month}
                tabIndex={0}
                className="group relative flex flex-1 items-end justify-center gap-0.5 rounded-md outline-none hover:bg-surface-2/60 focus-visible:bg-surface-2/60"
              >
                <div className="w-1/3 max-w-6 rounded-t bg-series-1" style={{ height: `${(d.income / 100 / max) * 100}%` }} />
                <div className="w-1/3 max-w-6 rounded-t bg-series-2" style={{ height: `${(d.expense / 100 / max) * 100}%` }} />
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg group-hover:block group-focus-visible:block">
                  <p className="mb-1 font-medium">{formatMonth(d.month)}</p>
                  <p className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-series-1" />Receitas <b className="ml-auto pl-3 tabular-nums">{formatMoney(d.income)}</b></p>
                  <p className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-series-2" />Despesas <b className="ml-auto pl-3 tabular-nums">{formatMoney(d.expense)}</b></p>
                  <p className="mt-1 border-t border-border pt-1 text-muted">Resultado <b className="pl-3 tabular-nums text-text">{formatMoney(d.income - d.expense)}</b></p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-8 mt-1.5 flex text-[11px] text-muted">
        {data.map((d) => (
          <span key={d.month} className="flex-1 text-center">{formatMonth(d.month, true)}</span>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted">Ver em tabela</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-left text-muted">
            <tr><th className="py-1 font-normal">Mês</th><th className="text-right font-normal">Receitas</th><th className="text-right font-normal">Despesas</th><th className="text-right font-normal">Resultado</th></tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.month} className="border-t border-border">
                <td className="py-1">{formatMonth(d.month, true)}</td>
                <td className="text-right">{formatMoney(d.income)}</td>
                <td className="text-right">{formatMoney(d.expense)}</td>
                <td className="text-right">{formatMoney(d.income - d.expense)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

type CategorySlice = { categoryId: string | null; name: string; color: string; total: number };

/** Ranking horizontal de despesas por categoria (uma série, um tom). */
export function CategoryBars({ data, month }: { data: CategorySlice[]; month: string }) {
  const total = data.reduce((s, d) => s + d.total, 0);
  const max = Math.max(...data.map((d) => d.total), 1);
  return (
    <ul className="space-y-2.5">
      {data.map((d) => {
        const pct = total > 0 ? Math.round((d.total / total) * 100) : 0;
        const row = (
          <>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{d.name}</span>
              <span className="shrink-0 tabular-nums">
                {formatMoney(d.total)} <span className="text-xs text-muted">· {pct}%</span>
              </span>
            </div>
            <div className="h-2.5 w-full">
              <div className="h-full rounded-r bg-series-1" style={{ width: `${Math.max(1, (d.total / max) * 100)}%` }} />
            </div>
          </>
        );
        return (
          <li key={d.categoryId ?? "none"}>
            {d.categoryId ? (
              <Link
                href={`/lancamentos?m=${month}&categoria=${d.categoryId}`}
                title={`Ver lançamentos de ${d.name}`}
                className="block rounded-lg p-1 hover:bg-surface-2"
              >
                {row}
              </Link>
            ) : (
              <div className="p-1">{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
