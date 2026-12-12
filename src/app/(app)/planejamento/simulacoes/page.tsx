import { eq, asc } from "drizzle-orm";
import { db } from "@/db";
import { households, scenarios } from "@/db/schema";
import { isCashType } from "@/lib/accountTypes";
import { requireUser } from "@/lib/auth";
import { formatMonth } from "@/lib/dates";
import { planning } from "@/lib/planningData";
import { getAccounts } from "@/lib/queries";
import { compareScenario } from "@/lib/scenarios";
import { QuickSimulator, ScenarioManager } from "@/components/Scenarios";
import { Money } from "@/components/ui";

export const metadata = { title: "Simulações" };

const th = "px-3 py-2 text-right font-medium";
const td = "px-3 py-2 text-right";

export default async function SimulationsPage() {
  const user = await requireUser();
  const [plan, accounts, list, [household]] = await Promise.all([
    planning(user.householdId, { horizon: 24 }),
    getAccounts(user.householdId),
    db.select().from(scenarios).where(eq(scenarios.householdId, user.householdId)).orderBy(asc(scenarios.createdAt)),
    db.select({ workHours: households.workHours }).from(households).where(eq(households.id, user.householdId)),
  ]);
  const startBalance = accounts.filter((a) => !a.archived && isCashType(a.type)).reduce((s, a) => s + a.balance, 0);
  const base = plan.projection.months.map((m) => ({ month: m.month, result: m.result, income: m.income }));
  const active = list.filter((s) => s.active);
  const cmp = compareScenario(base, active.flatMap((s) => s.items), startBalance);
  const monthlyIncome = base[0]?.income ?? 0;

  return (
    <>
      <section>
        <h2 className="h2 mb-1">Simulador rápido de compra</h2>
        <p className="mb-2 text-xs text-muted">Digite e veja o efeito na hora. Nada é gravado.</p>
        <QuickSimulator base={base} startBalance={startBalance} monthlyIncome={monthlyIncome} workHours={household?.workHours ?? null} />
      </section>

      <section className="mt-8">
        <h2 className="h2 mb-1">Cenários</h2>
        <p className="mb-2 text-xs text-muted">
          Cada cenário é um conjunto de hipóteses guardado à parte. Nenhum cenário cria, altera ou apaga lançamentos: para
          tornar real, registre o lançamento ou a conta fixa normalmente.
        </p>
        <ScenarioManager scenarios={list.map((s) => ({ id: s.id, name: s.name, active: s.active, items: s.items }))} base={base} startBalance={startBalance} />
      </section>

      {active.some((s) => s.items.length > 0) && (
        <section className="mt-8">
          <h2 className="h2 mb-1">Base x simulado</h2>
          <p className="mb-2 text-xs text-muted">
            Soma de {active.length === 1 ? "1 cenário marcado" : `${active.length} cenários marcados`}: {active.map((s) => s.name).join(", ")}.
            Impacto acumulado em 24 meses: <b className={cmp.totalImpact < 0 ? "text-expense" : "text-income"}><Money cents={cmp.totalImpact} /></b>
            {cmp.minSimulated && <> · menor saldo simulado <Money cents={cmp.minSimulated.balance} /> em {formatMonth(cmp.minSimulated.month, true)}</>}
            {cmp.minBase && <> (na base, <Money cents={cmp.minBase.balance} /> em {formatMonth(cmp.minBase.month, true)})</>}
            {cmp.firstDeficit && <> · <span className="font-medium text-expense">saldo negativo a partir de {formatMonth(cmp.firstDeficit, true)}</span></>}
          </p>
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="px-3 py-2 text-left font-medium">Mês</th>
                  <th className={th}>Sobra base</th>
                  <th className={th}>Efeito dos cenários</th>
                  <th className={th}>Sobra simulada</th>
                  <th className={th}>Renda comprometida a mais</th>
                  <th className={th}>Saldo base</th>
                  <th className={th}>Saldo simulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cmp.months.map((m) => (
                  <tr key={m.month}>
                    <td className="whitespace-nowrap px-3 py-2">{formatMonth(m.month, true)}</td>
                    <td className={td}><Money cents={m.base} signed /></td>
                    <td className={td}>{m.delta ? <Money cents={m.delta} signed /> : <span className="text-muted">—</span>}</td>
                    <td className={`${td} font-semibold`}><Money cents={m.simulated} signed /></td>
                    <td className={td}>{m.commitment ? `${Math.round(m.commitment * 100)}%` : <span className="text-muted">—</span>}</td>
                    <td className={`${td} text-muted`}><Money cents={m.baseBalance} /></td>
                    <td className={td}><Money cents={m.simulatedBalance} signed /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            A base é a projeção da aba Projeção. Financiamentos usam a tabela Price com a taxa que você informou; seguros,
            tarifas e impostos do contrato não estão incluídos.
          </p>
        </section>
      )}
    </>
  );
}
