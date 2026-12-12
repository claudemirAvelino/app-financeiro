import { freeBalanceData } from "@/lib/overview";
import { requireUser } from "@/lib/auth";
import { planning } from "@/lib/planningData";
import { addMonthsToMonth, formatMonth } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import Link from "next/link";
import { getAccounts } from "@/lib/queries";
import { Empty, Money } from "@/components/ui";

export const metadata = { title: "Planejamento" };

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const th = "px-3 py-2 text-right font-medium";
const td = "px-3 py-2 text-right";

const HORIZONS = [12, 24, 36];
const VIEWS = [{ v: "m", label: "Mensal", size: 1 }, { v: "t", label: "Trimestral", size: 3 }, { v: "s", label: "Semestral", size: 6 }, { v: "a", label: "Anual", size: 12 }];

export default async function PlanningPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const horizon = HORIZONS.includes(Number(sp.h)) ? Number(sp.h) : 12;
  const view = VIEWS.find((x) => x.v === sp.v) ?? VIEWS[0];
  const [{ current, breakdown, projection, installments }, accounts, free] = await Promise.all([
    planning(user.householdId, { horizon }),
    getAccounts(user.householdId),
    freeBalanceData(user.householdId),
  ]);
  const active = accounts.filter((x) => !x.archived);
  // A projeção começa no mês que vem, então parte do saldo previsto para o fim deste mês.
  const startBalance = free.endOfMonth;
  const loans = active.filter((x) => x.type === "loan" && x.balance < 0);
  // Agrupa os meses da projeção em trimestres, semestres ou anos; o saldo é o do último mês do grupo.
  const periods = Array.from({ length: Math.ceil(projection.months.length / view.size) }, (_, i) => {
    const chunk = projection.months.slice(i * view.size, (i + 1) * view.size);
    const sum = (k: "income" | "incomeConfirmed" | "fixed" | "fixedConfirmed" | "installments" | "variable" | "result") => chunk.reduce((s, m) => s + m[k], 0);
    return {
      label: chunk.length === 1 ? formatMonth(chunk[0].month, true) : `${formatMonth(chunk[0].month, true)} a ${formatMonth(chunk[chunk.length - 1].month, true)}`,
      incomeConfirmed: sum("incomeConfirmed"), incomeEstimated: sum("income") - sum("incomeConfirmed"),
      fixedConfirmed: sum("fixedConfirmed"), fixedEstimated: sum("fixed") - sum("fixedConfirmed"),
      installments: sum("installments"), variable: sum("variable"), result: sum("result"),
      balance: startBalance + chunk[chunk.length - 1].accumulated,
    };
  });
  const firstNegative = projection.months.find((m) => startBalance + m.accumulated < 0);
  const complete = breakdown.filter((b) => b.month !== current && (b.income || b.fixed || b.variable || b.temporary));
  const avg = complete.length ? Math.round(complete.reduce((s, b) => s + b.result, 0) / complete.length) : 0;
  const a = projection.assumptions;
  const firstDeficit = projection.months.find((m) => m.accumulated < 0);
  const ending = installments.filter((p) => p.remaining >= 0);
  const running = ending.filter((p) => p.remaining > 0);
  const freed = ending.map((_, i) => ending.slice(0, i + 1).reduce((s, p) => s + p.amount, 0));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="card">
          <p className="text-xs text-muted">Sobra média por mês</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={avg} signed /></p>
          <p className="mt-1 text-xs text-muted">{complete.length} {complete.length === 1 ? "mês completo" : "meses completos"}</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">Sobra prevista em {horizon} meses</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={projection.months.at(-1)?.accumulated ?? 0} signed /></p>
          <p className="mt-1 text-xs text-muted">{firstNegative ? `saldo em contas fica negativo em ${formatMonth(firstNegative.month, true)}` : firstDeficit ? `acumulado fica negativo em ${formatMonth(firstDeficit.month, true)}` : "sem mês com saldo negativo"}</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">Parcelas em andamento</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={running.reduce((s, p) => s + p.amount, 0)} /></p>
          <p className="mt-1 text-xs text-muted">por mês · {running.length} {running.length === 1 ? "parcelamento" : "parcelamentos"}</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">Gasto variável médio</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={a.variable} /></p>
          <p className="mt-1 text-xs text-muted">{a.baseMonths.length ? `média de ${a.baseMonths.map((m) => formatMonth(m, true)).join(", ")}` : "ainda sem mês completo"}</p>
        </div>
      </div>

      <section className="mt-8">
        <h2 className="h2 mb-1">Para onde foi o dinheiro</h2>
        <p className="mb-2 text-xs text-muted">
          Pelo dia de cada lançamento (compra no cartão conta no mês da compra). Transferências entre contas suas e a
          parte que outras pessoas devem nos gastos divididos ficam de fora.
        </p>
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th className="px-3 py-2 text-left font-medium">Mês</th>
                <th className={th}>Sobra</th>
                <th className={th}>% da renda</th>
                <th className={th}>Receitas</th>
                <th className={th}>Fixos</th>
                <th className={th}>Parcelas</th>
                <th className={th}>Variáveis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {breakdown.map((b) => (
                <tr key={b.month}>
                  <td className="whitespace-nowrap px-3 py-2">{formatMonth(b.month, true)}{b.month === current && <span className="text-muted"> (até hoje)</span>}</td>
                  <td className={`${td} font-semibold`}><Money cents={b.result} signed /></td>
                  <td className={td}>{pct(b.savingsRate)}</td>
                  <td className={td}><Money cents={b.income} /></td>
                  <td className={td}><Money cents={b.fixed} /></td>
                  <td className={td}><Money cents={b.temporary} /></td>
                  <td className={td}><Money cents={b.variable} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="h2">Projeção dos próximos {horizon} meses</h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="flex overflow-hidden rounded-lg border border-border">
              {HORIZONS.map((h) => (
                <Link key={h} href={`/planejamento?h=${h}&v=${view.v}`} aria-current={h === horizon ? "true" : undefined} className={`px-2.5 py-1.5 ${h === horizon ? "bg-primary-soft font-medium text-primary" : "bg-surface text-muted"}`}>{h} meses</Link>
              ))}
            </span>
            <span className="flex overflow-hidden rounded-lg border border-border">
              {VIEWS.map((x) => (
                <Link key={x.v} href={`/planejamento?h=${horizon}&v=${x.v}`} aria-current={x.v === view.v ? "true" : undefined} className={`px-2.5 py-1.5 ${x.v === view.v ? "bg-primary-soft font-medium text-primary" : "bg-surface text-muted"}`}>{x.label}</Link>
              ))}
            </span>
          </div>
        </div>
        <p className="mb-2 text-xs text-muted">
          Parte de {formatMoney(startBalance)}, o saldo previsto para o fim deste mês (o de hoje, menos o que ainda vence e mais o que ainda entra). <b>Confirmado</b> é o que está cadastrado: contas fixas
          pelo calendário e parcelas pelo que falta de cada parcelamento. <b>Estimado</b> é a média de{" "}
          {a.baseMonths.length ? a.baseMonths.map((m) => formatMonth(m, true)).join(", ") : "meses anteriores (ainda sem mês completo)"}: outras receitas{" "}
          {formatMoney(a.otherIncome)}, custos fixos no cartão e no débito {formatMoney(a.fixedCosts)} e gastos variáveis{" "}
          {formatMoney(a.variable)} por mês.
          {a.skipped.length > 0 &&
            ` ${a.skipped.map((m) => formatMonth(m, true)).join(", ")} ficou de fora da média por ter movimento muito acima do normal.`}
        </p>
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th className="px-3 py-2 text-left font-medium">Período</th>
                <th className={th}>Sobra</th>
                <th className={th}>Saldo no fim</th>
                <th className={th}>Receitas cadastradas</th>
                <th className={th}>Outras receitas (est.)</th>
                <th className={th}>Contas fixas</th>
                <th className={th}>Fixos recorrentes (est.)</th>
                <th className={th}>Parcelas</th>
                <th className={th}>Variáveis (est.)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {periods.map((m) => (
                <tr key={m.label}>
                  <td className="whitespace-nowrap px-3 py-2">{m.label}</td>
                  <td className={`${td} font-semibold`}><Money cents={m.result} signed /></td>
                  <td className={td}><Money cents={m.balance} signed /></td>
                  <td className={td}><Money cents={m.incomeConfirmed} /></td>
                  <td className={`${td} text-muted`}><Money cents={m.incomeEstimated} /></td>
                  <td className={td}><Money cents={m.fixedConfirmed} /></td>
                  <td className={`${td} text-muted`}><Money cents={m.fixedEstimated} /></td>
                  <td className={td}><Money cents={m.installments} /></td>
                  <td className={`${td} text-muted`}><Money cents={m.variable} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          Saldo no fim = saldo previsto para o fim deste mês + sobras até o período. É uma estimativa: não prevê reajustes, 13º, impostos anuais nem
          compras novas, e conta cada gasto no mês em que acontece (a fatura do cartão é paga no mês seguinte). Para testar
          hipóteses sem mexer nos lançamentos, use <Link href="/planejamento/simulacoes" className="font-medium text-primary">Simulações</Link>.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="h2 mb-1">Calendário de liberação</h2>
        <p className="mb-2 text-xs text-muted">
          Quando cada parcelamento termina e quanto passa a sobrar por mês. Seguros e outros custos fixos parcelados não
          entram, porque renovam.
        </p>
        {ending.length === 0 ? (
          <Empty>Nenhum parcelamento em andamento.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="px-3 py-2 text-left font-medium">Parcelamento</th>
                  <th className={th}>Por mês</th>
                  <th className={th}>Faltam</th>
                  <th className={th}>Última parcela</th>
                  <th className={th}>Livre a partir de</th>
                  <th className={th}>Liberado acumulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ending.map((p, i) => {
                  return (
                    <tr key={i}>
                      <td className="px-3 py-2">
                        <span className="block max-w-[16rem] truncate">{p.description}</span>
                        <span className="text-xs text-muted">{p.accountName} · {p.total} parcelas</span>
                      </td>
                      <td className={td}><Money cents={p.amount} /></td>
                      <td className={td}>{p.remaining}</td>
                      <td className={td}>{formatMonth(p.lastMonth, true)}</td>
                      <td className={td}>{formatMonth(p.freeFrom, true)}</td>
                      <td className={`${td} font-semibold`}><Money cents={freed[i]} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {loans.length > 0 && (
          <>
            <h3 className="mb-2 mt-5 text-sm font-semibold">Financiamentos e empréstimos</h3>
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface text-sm">
              {loans.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{l.name}</span>
                    <span className="text-xs text-muted">
                      {l.rateLabel ?? "taxa não informada"}
                      {l.installmentsLeft ? ` · faltam ${l.installmentsLeft} parcelas` : ""}
                      {l.endsOn ? ` · última em ${formatMonth(l.endsOn.slice(0, 7), true)}, livre a partir de ${formatMonth(addMonthsToMonth(l.endsOn.slice(0, 7), 1), true)}` : " · sem data final informada"}
                    </span>
                  </span>
                  <span className="text-muted">saldo devedor <Money cents={-l.balance} className="font-semibold text-text" /></span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
