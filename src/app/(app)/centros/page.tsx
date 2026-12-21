import Link from "next/link";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { transactions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatMonth, monthOf, todayISO } from "@/lib/dates";
import { getCenters } from "@/lib/queries";
import { CenterButton } from "@/components/Centers";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";

export const metadata = { title: "Centros e projetos" };

// Dinheiro posto num bem (compra do carro para revenda, reforma) é transferência para a conta do bem,
// mas é custo do projeto; o que volta do bem para a conta (parte do sócio) entra como devolução.
const ASSET = (id: typeof transactions.accountId | typeof transactions.toAccountId) => sql`(select a.type from accounts a where a.id = ${id}) = 'asset'`;
const COST = sql`(${transactions.type} = 'expense' or (${transactions.type} = 'transfer' and ${ASSET(transactions.toAccountId)}))`;
const REFUND = sql`(${transactions.type} = 'income' or (${transactions.type} = 'transfer' and ${ASSET(transactions.accountId)}))`;

export default async function CentersPage() {
  const user = await requireUser();
  const month = monthOf(todayISO());
  const year = month.slice(0, 4);
  const [list, totals] = await Promise.all([
    getCenters(user.householdId),
    db
      .select({
        centerId: transactions.centerId,
        month: sql<string>`coalesce(sum(case when ${COST} and to_char(${transactions.date}, 'YYYY-MM') = ${month} then ${transactions.amount} end), 0)`,
        year: sql<string>`coalesce(sum(case when ${COST} and to_char(${transactions.date}, 'YYYY') = ${year} then ${transactions.amount} end), 0)`,
        paid: sql<string>`coalesce(sum(case when ${COST} and ${transactions.paid} then ${transactions.amount} end), 0)`,
        pending: sql<string>`coalesce(sum(case when ${COST} and not ${transactions.paid} then ${transactions.amount} end), 0)`,
        refunds: sql<string>`coalesce(sum(case when ${REFUND} then ${transactions.amount} end), 0)`,
        count: sql<number>`count(*)::int`,
      })
      .from(transactions)
      .where(and(eq(transactions.householdId, user.householdId), isNotNull(transactions.centerId)))
      .groupBy(transactions.centerId),
  ]);
  const of = (id: string) => {
    const t = totals.find((x) => x.centerId === id);
    return { month: Number(t?.month ?? 0), year: Number(t?.year ?? 0), paid: Number(t?.paid ?? 0), pending: Number(t?.pending ?? 0), refunds: Number(t?.refunds ?? 0), count: t?.count ?? 0 };
  };
  const centers = list.filter((c) => c.kind === "center");
  const projects = list.filter((c) => c.kind === "project");
  return (
    <>
      <PageHeader title="Centros e projetos">
        <CenterButton kind="center" className="btn">+ Centro de custo</CenterButton>
        <CenterButton kind="project">+ Projeto</CenterButton>
      </PageHeader>
      <p className="mb-4 text-xs text-muted">
        O centro de custo responde “isso é de quê?” (casa, carro, cada animal); a categoria continua respondendo “que tipo de
        gasto é?”. Cada lançamento tem no máximo um centro ou projeto, então os totais nunca se somam em dobro. Escolha o
        centro no formulário do lançamento.
      </p>

      <h2 className="h2 mb-2">Centros de custo</h2>
      {centers.length === 0 ? (
        <Empty>Nenhum centro de custo. Crie um para a casa, para cada veículo, para cada animal…</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {centers.map((c) => {
            const t = of(c.id);
            return (
              <li key={c.id} className={`card ${c.done ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate font-medium">{c.name}{c.done && " · encerrado"}</p>
                  <CenterButton center={c} kind="center" className="btn btn-sm">Editar</CenterButton>
                </div>
                <p className="mt-2 text-2xl font-semibold"><Money cents={t.month} /></p>
                <p className="mb-2 text-xs text-muted">
                  em {formatMonth(month, true)}{c.budget ? <> de <Money cents={c.budget} /> previstos</> : ""} · <Money cents={t.year} /> em {year}
                </p>
                {c.budget ? <Progress value={t.month} max={c.budget} tone={t.month > c.budget ? "expense" : t.month > c.budget * 0.8 ? "warning" : "primary"} /> : null}
                {c.notes && <p className="mt-2 whitespace-pre-line text-xs text-muted">{c.notes}</p>}
                <Link href={`/lancamentos?centro=${c.id}`} className="mt-2 inline-block text-xs font-medium text-primary">Ver lançamentos ({t.count})</Link>
              </li>
            );
          })}
        </ul>
      )}

      <h2 className="h2 mb-2 mt-8">Projetos</h2>
      {projects.length === 0 ? (
        <Empty>Nenhum projeto. Use para reforma, obra, viagem ou uma compra grande, com orçamento e acompanhamento.</Empty>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {projects.map((p) => {
            const t = of(p.id);
            const spent = t.paid - t.refunds;
            const committed = spent + t.pending;
            const financial = p.budget ? Math.round((spent / p.budget) * 100) : null;
            return (
              <li key={p.id} className={`card ${p.done ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}{p.done && " · concluído"}</p>
                    <p className="text-xs text-muted">
                      {p.startDate ? `de ${formatDate(p.startDate)}` : "sem data de início"}{p.endDate ? ` até ${formatDate(p.endDate)}` : ""}
                    </p>
                  </div>
                  <CenterButton center={p} kind="project" className="btn btn-sm">Editar</CenterButton>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs text-muted">Orçamento</dt><dd className="font-semibold">{p.budget ? <Money cents={p.budget} /> : "—"}</dd></div>
                  <div><dt className="text-xs text-muted">Já pago</dt><dd className="font-semibold"><Money cents={spent} /></dd></div>
                  <div><dt className="text-xs text-muted">A pagar</dt><dd className="font-semibold"><Money cents={t.pending} /></dd></div>
                  <div>
                    <dt className="text-xs text-muted">{p.budget && committed > p.budget ? "Acima do orçamento" : "Ainda disponível"}</dt>
                    <dd className={`font-semibold ${p.budget && committed > p.budget ? "text-expense" : ""}`}>{p.budget ? <Money cents={Math.abs(p.budget - committed)} /> : "—"}</dd>
                  </div>
                </dl>
                {p.budget ? <div className="mt-3"><Progress value={committed} max={p.budget} tone={committed > p.budget ? "expense" : committed > p.budget * 0.9 ? "warning" : "primary"} /></div> : null}
                <p className="mt-2 text-xs text-muted">
                  {financial !== null && <>Execução financeira {financial}% (pago ÷ orçamento)</>}
                  {p.progress !== null && <>{financial !== null ? " · " : ""}execução física {p.progress}% (informada por você)</>}
                  {p.initialBudget && p.budget && p.initialBudget !== p.budget && <> · orçamento inicial <Money cents={p.initialBudget} />, revisado em <Money cents={p.budget - p.initialBudget} signed /></>}
                  {t.refunds > 0 && <> · <Money cents={t.refunds} /> em devoluções já descontados</>}
                </p>
                {p.notes && <p className="mt-2 whitespace-pre-line text-xs text-muted">{p.notes}</p>}
                <Link href={`/lancamentos?centro=${p.id}`} className="mt-2 inline-block text-xs font-medium text-primary">Ver lançamentos ({t.count})</Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
