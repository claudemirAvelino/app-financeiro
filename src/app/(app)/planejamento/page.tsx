import { requireUser } from "@/lib/auth";
import { planning } from "@/lib/planningData";
import { formatMonth } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { Empty, Money, PageHeader } from "@/components/ui";

export const metadata = { title: "Planejamento" };

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const th = "px-3 py-2 text-right font-medium";
const td = "px-3 py-2 text-right";

export default async function PlanningPage() {
  const user = await requireUser();
  const { current, breakdown, projection, installments } = await planning(user.householdId);
  const complete = breakdown.filter((b) => b.month !== current && (b.income || b.fixed || b.variable || b.temporary));
  const avg = complete.length ? Math.round(complete.reduce((s, b) => s + b.result, 0) / complete.length) : 0;
  const a = projection.assumptions;
  const firstDeficit = projection.months.find((m) => m.accumulated < 0);
  const ending = installments.filter((p) => p.remaining >= 0);
  const running = ending.filter((p) => p.remaining > 0);
  const freed = ending.map((_, i) => ending.slice(0, i + 1).reduce((s, p) => s + p.amount, 0));

  return (
    <>
      <PageHeader title="Planejamento" />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="card">
          <p className="text-xs text-muted">Sobra média por mês</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={avg} signed /></p>
          <p className="mt-1 text-xs text-muted">{complete.length} {complete.length === 1 ? "mês completo" : "meses completos"}</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">Sobra prevista em 12 meses</p>
          <p className="mt-1 text-xl font-semibold sm:text-2xl"><Money cents={projection.months.at(-1)?.accumulated ?? 0} signed /></p>
          <p className="mt-1 text-xs text-muted">{firstDeficit ? `acumulado fica negativo em ${formatMonth(firstDeficit.month, true)}` : "sem mês com acumulado negativo"}</p>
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
        <h2 className="h2 mb-1">Projeção dos próximos 12 meses</h2>
        <p className="mb-2 text-xs text-muted">
          Contas fixas cadastradas entram pelo calendário; parcelas, pelo que falta de cada parcelamento. O restante é
          estimado pela média de {a.baseMonths.map((m) => formatMonth(m, true)).join(", ")}: outras receitas{" "}
          {formatMoney(a.otherIncome)}, custos fixos no cartão e no débito {formatMoney(a.fixedCosts)} e gastos variáveis{" "}
          {formatMoney(a.variable)} por mês.
          {a.skipped.length > 0 &&
            ` ${a.skipped.map((m) => formatMonth(m, true)).join(", ")} ficou de fora da média por ter movimento muito acima do normal.`}
        </p>
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th className="px-3 py-2 text-left font-medium">Mês</th>
                <th className={th}>Sobra</th>
                <th className={th}>Acumulado</th>
                <th className={th}>Receitas</th>
                <th className={th}>Fixos</th>
                <th className={th}>Parcelas</th>
                <th className={th}>Variáveis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {projection.months.map((m) => (
                <tr key={m.month}>
                  <td className="px-3 py-2">{formatMonth(m.month, true)}</td>
                  <td className={`${td} font-semibold`}><Money cents={m.result} signed /></td>
                  <td className={td}><Money cents={m.accumulated} signed /></td>
                  <td className={td}><Money cents={m.income} /></td>
                  <td className={td}><Money cents={m.fixed} /></td>
                  <td className={td}><Money cents={m.installments} /></td>
                  <td className={td}><Money cents={m.variable} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          É uma estimativa: não prevê reajustes, 13º, impostos anuais nem compras novas. O acumulado é a soma das sobras
          a partir do mês que vem, sem contar o saldo de hoje.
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
      </section>
    </>
  );
}
