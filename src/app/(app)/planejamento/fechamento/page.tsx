import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { monthClosings } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { closingSummary } from "@/lib/closing";
import { addMonthsToMonth, formatMonth, isMonth, monthOf, todayISO } from "@/lib/dates";
import { ClosingButtons } from "@/components/Closing";
import { Money } from "@/components/ui";

export const metadata = { title: "Fechamento do mês" };

const when = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(d);

export default async function ClosingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const current = monthOf(todayISO());
  const last = addMonthsToMonth(current, -1);
  const param = (await searchParams).m;
  const month = typeof param === "string" && isMonth(param) && param < current ? param : last;
  const [live, history, all] = await Promise.all([
    closingSummary(user.householdId, month),
    db.select().from(monthClosings).where(and(eq(monthClosings.householdId, user.householdId), eq(monthClosings.month, month))).orderBy(desc(monthClosings.closedAt)),
    db.select({ month: monthClosings.month, reopenedAt: monthClosings.reopenedAt }).from(monthClosings).where(eq(monthClosings.householdId, user.householdId)),
  ]);
  const closing = history.find((h) => !h.reopenedAt) ?? null;
  const s = closing?.snapshot ?? live;
  const changed = closing && (live.income !== s.income || live.expense !== s.expense);
  const closedMonths = new Set(all.filter((c) => !c.reopenedAt).map((c) => c.month));
  const months = Array.from({ length: 12 }, (_, i) => addMonthsToMonth(last, -i));
  const row = (label: string, planned: number | null, real: number, sign = false) => (
    <tr>
      <td className="px-3 py-2">{label}</td>
      <td className="px-3 py-2 text-right">{planned === null ? <span className="text-muted">—</span> : <Money cents={planned} />}</td>
      <td className="px-3 py-2 text-right font-semibold"><Money cents={real} signed={sign} /></td>
      <td className="px-3 py-2 text-right">{planned === null ? <span className="text-muted">—</span> : <Money cents={real - planned} />}</td>
    </tr>
  );
  return (
    <>
      <div className="mb-4 flex gap-1 overflow-x-auto">
        {months.map((m) => (
          <Link
            key={m} href={`/planejamento/fechamento?m=${m}`} aria-current={m === month ? "page" : undefined}
            className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs ${m === month ? "border-primary bg-primary-soft font-medium text-primary" : "border-border bg-surface text-muted"}`}
          >
            {formatMonth(m, true)}{closedMonths.has(m) ? " · fechado" : ""}
          </Link>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="h2">{formatMonth(month)}</h2>
          <p className="text-xs text-muted">
            {closing
              ? `Fechado por ${closing.closedBy} em ${when(closing.closedAt)}. Os números abaixo são os do dia do fechamento.`
              : "Mês aberto: os números abaixo são os de agora."}
          </p>
        </div>
        <ClosingButtons month={month} closed={Boolean(closing)} />
      </div>

      {changed && (
        <p className="mb-3 rounded-xl border border-border bg-surface-2 p-3 text-sm">
          Depois do fechamento os lançamentos deste mês mudaram (por exemplo, pela sincronização do banco): hoje as receitas
          somam <Money cents={live.income} /> e as despesas <Money cents={live.expense} />. Reabra e feche de novo para
          atualizar o registro.
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[32rem] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              <th className="px-3 py-2 text-left font-medium"> </th>
              <th className="px-3 py-2 text-right font-medium">Previsto</th>
              <th className="px-3 py-2 text-right font-medium">Realizado</th>
              <th className="px-3 py-2 text-right font-medium">Diferença</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {row("Receitas", s.plannedIncome, s.income)}
            {row("Despesas", s.plannedExpense, s.expense)}
            {row("Resultado", s.plannedIncome - s.plannedExpense, s.income - s.expense, true)}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">
        Previsto = contas fixas, contas a pagar e receber e parcelas que estavam lançadas para o mês. Realizado = tudo o que
        foi pago ou recebido, inclusive gastos do dia a dia, sem transferências entre contas.
        {s.pendingBills > 0 && <> Ficaram <b className="text-expense"><Money cents={s.pendingBills} /></b> em contas não pagas (conciliação pendente).</>}
        {s.netWorth !== null && <> Patrimônio líquido no fim do mês: <b><Money cents={s.netWorth} /></b>.</>}
      </p>

      {s.categories.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">Despesas por categoria</h3>
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[28rem] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="px-3 py-2 text-left font-medium">Categoria</th>
                  <th className="px-3 py-2 text-right font-medium">Gasto</th>
                  <th className="px-3 py-2 text-right font-medium">Orçamento</th>
                  <th className="px-3 py-2 text-right font-medium">Estouro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {s.categories.map((c) => (
                  <tr key={c.name}>
                    <td className="px-3 py-2">{c.name}</td>
                    <td className="px-3 py-2 text-right"><Money cents={c.total} /></td>
                    <td className="px-3 py-2 text-right">{c.budget === null ? <span className="text-muted">—</span> : <Money cents={c.budget} />}</td>
                    <td className="px-3 py-2 text-right">{c.budget !== null && c.total > c.budget ? <Money cents={c.total - c.budget} className="text-expense" /> : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">Histórico deste mês</h3>
          <ul className="space-y-1 text-xs text-muted">
            {history.map((h) => (
              <li key={h.id}>
                Fechado por {h.closedBy} em {when(h.closedAt)}
                {h.reopenedAt && ` · reaberto por ${h.reopenedBy} em ${when(h.reopenedAt)}`}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6">
        <h3 className="mb-2 text-sm font-semibold">Exportar</h3>
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-sm" href={`/api/export?format=csv&m=${month}`}>Lançamentos de {formatMonth(month, true)} (CSV)</a>
          <a className="btn btn-sm" href="/api/export?format=csv">Todos os lançamentos (CSV)</a>
          <a className="btn btn-sm" href="/api/export?format=json">Cópia completa dos dados (JSON)</a>
        </div>
        <p className="mt-2 text-xs text-muted">O CSV abre no Excel e no Google Planilhas. A cópia completa serve de backup e não inclui senhas nem chaves de acesso.</p>
      </section>
    </>
  );
}
