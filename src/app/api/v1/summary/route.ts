import { authenticateApi, denied } from "@/lib/apiAuth";
import { netWorth } from "@/lib/accountTypes";
import { indicators } from "@/lib/indicators";
import { freeBalanceData, insightsData } from "@/lib/overview";
import { planning } from "@/lib/planningData";
import { getAccounts } from "@/lib/queries";

/** Panorama de hoje: saldo livre, indicadores (com a fórmula de cada um) e alertas. Valores em centavos. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return denied(request);
  const accounts = await getAccounts(auth.householdId);
  const [free, insights, plan] = await Promise.all([
    freeBalanceData(auth.householdId, accounts),
    insightsData(auth.householdId),
    planning(auth.householdId, { history: 13 }),
  ]);
  const nw = netWorth(accounts.filter((a) => !a.archived));
  const { baseMonths, skipped } = plan.projection.assumptions;
  const complete = plan.breakdown.filter((b) => b.month !== plan.current && (b.income || b.fixed || b.variable || b.temporary));
  return Response.json({
    freeBalance: {
      cashCents: free.cash, freeCents: free.free, until: free.until, perDayCents: free.perDay, days: free.days,
      endOfMonthCents: free.endOfMonth, reservedCents: free.reserved, overdueCents: free.overdue,
      nextIncome: free.nextIncome && { date: free.nextIncome.date, amountCents: free.nextIncome.amount, description: free.nextIncome.label },
      commitments: free.due.map((c) => ({ date: c.date, amountCents: c.amount, description: c.label, kind: c.kind })),
    },
    netWorth: nw,
    indicators: indicators({
      base: complete.filter((b) => baseMonths.includes(b.month)),
      oldest: complete.find((b) => b.fixed > 0 && !skipped.includes(b.month)) ?? null,
      cash: nw.cash, invested: nw.invested, assets: nw.assets, debts: nw.debts,
    }).map((i) => ({ key: i.key, label: i.label, value: i.value, unit: i.unit, formula: i.formula })),
    baseMonths, skippedMonths: skipped,
    insights: insights.map((i) => ({ severity: i.severity, title: i.title, detail: i.detail })),
  });
}
