import Link from "next/link";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { centers, transactions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { formatDate, formatMonth, monthOf, todayISO } from "@/lib/dates";
import { partnership, saleResult } from "@/lib/partnership";
import { getCenters } from "@/lib/queries";
import { CenterButton } from "@/components/Centers";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";

export const metadata = { title: "Centros e projetos" };

const formatShare = (bps: number) => `${String(bps / 100).replace(".", ",")}%`;

// Dinheiro posto num bem (compra do carro para revenda, reforma) é transferência para a conta do bem,
// mas é custo do projeto; o que volta do bem para a conta (parte do sócio) entra como devolução.
const ASSET = (id: typeof transactions.accountId | typeof transactions.toAccountId) => sql`(select a.type from accounts a where a.id = ${id}) = 'asset'`;
// Depois da venda, o que entra é o dinheiro dela e o que vai para o bem é acerto com o sócio: nada disso muda o custo.
const BEFORE_SALE = sql`(${centers.soldOn} is null or ${transactions.date} < ${centers.soldOn})`;
const COST = sql`(${transactions.type} = 'expense' or (${transactions.type} = 'transfer' and ${ASSET(transactions.toAccountId)} and ${BEFORE_SALE}))`;
const INCOME = sql`(${transactions.type} = 'income' and ${BEFORE_SALE})`;
const BACK = sql`(${transactions.type} = 'transfer' and ${ASSET(transactions.accountId)} and ${BEFORE_SALE})`;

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
        income: sql<string>`coalesce(sum(case when ${INCOME} then ${transactions.amount} end), 0)`,
        back: sql<string>`coalesce(sum(case when ${BACK} then ${transactions.amount} end), 0)`,
        count: sql<number>`count(*)::int`,
      })
      .from(transactions)
      .innerJoin(centers, eq(centers.id, transactions.centerId))
      .where(and(eq(transactions.householdId, user.householdId), isNotNull(transactions.centerId)))
      .groupBy(transactions.centerId),
  ]);
  const of = (id: string) => {
    const t = totals.find((x) => x.centerId === id);
    return { month: Number(t?.month ?? 0), year: Number(t?.year ?? 0), paid: Number(t?.paid ?? 0), pending: Number(t?.pending ?? 0), income: Number(t?.income ?? 0), back: Number(t?.back ?? 0), count: t?.count ?? 0 };
  };
  const costCenters = list.filter((c) => c.kind === "center");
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
      {costCenters.length === 0 ? (
        <Empty>Nenhum centro de custo. Crie um para a casa, para cada veículo, para cada animal…</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {costCenters.map((c) => {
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
            // Sociedade: o que voltou do bem para a conta é a parte que o sócio já mandou, não devolução.
            const shared = p.partnerName && p.partnerShareBps ? partnership({ paid: t.paid, income: t.income, back: t.back, partnerPaid: p.partnerPaid ?? 0, shareBps: p.partnerShareBps }) : null;
            const result = p.salePrice ? saleResult({ sale: p.salePrice, total: shared?.total ?? t.paid - t.income - t.back, shareBps: shared ? p.partnerShareBps! : 0, theirPaid: shared?.theirPaid ?? 0 }) : null;
            const refunds = t.income + (shared ? 0 : t.back);
            const spent = t.paid - t.income - t.back;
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
                {shared && (
                  <div className="mt-3 rounded-xl bg-surface-2 p-3">
                    <p className="text-xs text-muted">Em sociedade com {p.partnerName} · {formatShare(p.partnerShareBps!)} dele</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                      <div><dt className="text-xs text-muted">Custo total</dt><dd className="font-semibold"><Money cents={shared.total} /></dd></div>
                      <div><dt className="text-xs text-muted">Sua parte</dt><dd className="font-semibold"><Money cents={shared.mine} /></dd></div>
                      <div><dt className="text-xs text-muted">Parte de {p.partnerName}</dt><dd className="font-semibold"><Money cents={shared.theirs} /></dd></div>
                      <div>
                        <dt className="text-xs text-muted">{shared.owed > 0 ? `${p.partnerName} te deve` : shared.owed < 0 ? `Você deve a ${p.partnerName}` : "Acerto"}</dt>
                        <dd className={`font-semibold ${shared.owed > 0 ? "text-income" : shared.owed < 0 ? "text-expense" : ""}`}>{shared.owed === 0 ? "em dia" : <Money cents={Math.abs(shared.owed)} />}</dd>
                      </div>
                    </dl>
                    <p className="mt-2 text-xs text-muted">
                      {p.partnerName} já colocou <Money cents={shared.theirPaid} />
                      {p.partnerPaid ? <> (<Money cents={p.partnerPaid} /> pagos direto por ele)</> : null}; você colocou <Money cents={spent} /> do seu bolso.
                    </p>
                  </div>
                )}
                {result && (
                  <div className="mt-3 rounded-xl bg-surface-2 p-3">
                    <p className="text-xs text-muted">{p.soldOn ? `Vendido em ${formatDate(p.soldOn)}` : "Se vender por este preço (estimativa)"}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                      <div><dt className="text-xs text-muted">Venda</dt><dd className="font-semibold"><Money cents={p.salePrice!} /></dd></div>
                      <div><dt className="text-xs text-muted">{result.profit < 0 ? "Prejuízo" : "Lucro"}</dt><dd className="font-semibold"><Money cents={result.profit} signed /></dd></div>
                      {shared && (
                        <>
                          <div><dt className="text-xs text-muted">Sua parte</dt><dd className="font-semibold"><Money cents={result.mine} signed /></dd></div>
                          <div><dt className="text-xs text-muted">Parte de {p.partnerName}</dt><dd className="font-semibold"><Money cents={result.theirs} signed /></dd></div>
                        </>
                      )}
                    </dl>
                    {shared && (
                      <p className="mt-2 text-xs text-muted">
                        {result.toPartner >= 0
                          ? <>Se o dinheiro da venda cair na sua conta, <Money cents={result.toPartner} /> são de {p.partnerName}: o que ele colocou mais a parte dele no resultado.</>
                          : <>Mesmo com a venda, {p.partnerName} ainda te deve <Money cents={-result.toPartner} />.</>}
                      </p>
                    )}
                  </div>
                )}
                {p.budget ? <div className="mt-3"><Progress value={committed} max={p.budget} tone={committed > p.budget ? "expense" : committed > p.budget * 0.9 ? "warning" : "primary"} /></div> : null}
                <p className="mt-2 text-xs text-muted">
                  {financial !== null && <>Execução financeira {financial}% (pago ÷ orçamento)</>}
                  {p.progress !== null && <>{financial !== null ? " · " : ""}execução física {p.progress}% (informada por você)</>}
                  {p.initialBudget && p.budget && p.initialBudget !== p.budget && <> · orçamento inicial <Money cents={p.initialBudget} />, revisado em <Money cents={p.budget - p.initialBudget} signed /></>}
                  {refunds > 0 && <> · <Money cents={refunds} /> em devoluções já descontados</>}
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
