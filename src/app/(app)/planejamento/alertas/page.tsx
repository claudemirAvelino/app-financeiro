import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { dismissedInsights } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { insightsData } from "@/lib/overview";
import { InsightList, RestoreInsightsButton } from "@/components/Insights";
import { Empty } from "@/components/ui";

export const metadata = { title: "Alertas" };

export default async function InsightsPage() {
  const user = await requireUser();
  const [items, [{ n }]] = await Promise.all([
    insightsData(user.householdId),
    db.select({ n: sql<number>`count(*)::int` }).from(dismissedInsights).where(eq(dismissedInsights.householdId, user.householdId)),
  ]);
  return (
    <>
      <p className="mb-3 text-xs text-muted">
        Alertas calculados por regras fixas sobre os seus lançamentos, sem inteligência artificial: possível lançamento em
        dobro, categoria acima da média, custo fixo que subiu, cobrança que se repete, contas vencendo juntas, previsão de
        falta e parcelas que terminam. São indícios para você conferir, não conclusões.
      </p>
      {items.length === 0 ? <Empty>Nenhum alerta no momento.</Empty> : <InsightList items={items} />}
      {n > 0 && (
        <p className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted">
          {n} {n === 1 ? "alerta dispensado" : "alertas dispensados"}. <RestoreInsightsButton />
        </p>
      )}
    </>
  );
}
