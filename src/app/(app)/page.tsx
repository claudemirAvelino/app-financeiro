import Link from "next/link";
import { isCashType, netWorth } from "@/lib/accountTypes";
import { requireUser } from "@/lib/auth";
import {
  expensesByCategory, getAccounts, getBudgets, getGoals, invoiceTotals,
  listTransactions, monthlyHistory, monthTotals,
} from "@/lib/queries";
import { formatDate, formatMonth, monthEnd, monthOf, monthStart, resolveMonth, todayISO } from "@/lib/dates";
import { freeBalanceData, insightsData, monthViewData } from "@/lib/overview";
import { MonthPanel } from "@/components/MonthPanel";
import { InsightList } from "@/components/Insights";
import { invoiceMonthFor } from "@/lib/cards";
import { formatMoney } from "@/lib/money";
import { MonthNav } from "@/components/MonthNav";
import { BenefitSpend } from "@/components/BenefitSpend";
import { CategoryBars, MonthlyBars } from "@/components/charts";
import { TxList } from "@/components/TxList";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";
import { NewTransactionButton } from "@/components/AppData";

function Tile({ label, children, note, href }: { label: string; children: React.ReactNode; note?: React.ReactNode; href: string }) {
  return (
    <div className="card">
      <Link href={href} className="group -m-2 block rounded-xl p-2 hover:bg-surface-2">
        <p className="flex items-center justify-between gap-2 text-xs text-muted">
          {label}
          <span aria-hidden className="text-base leading-none text-primary opacity-60 group-hover:opacity-100">›</span>
        </p>
        <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{children}</p>
      </Link>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const hid = user.householdId;
  const month = resolveMonth((await searchParams).m);
  const today = todayISO();
  const range = { from: monthStart(month), to: monthEnd(month) };

  const [accounts, totals, byCategory, history, budgets, goals, bills, recent, invoices] = await Promise.all([
    getAccounts(hid),
    monthTotals(hid, month),
    expensesByCategory(hid, month),
    monthlyHistory(hid, month, 6),
    getBudgets(hid),
    getGoals(hid),
    listTransactions(hid, { ...range, billsOnly: true, type: "expense" }),
    listTransactions(hid, { ...range, limit: 6 }),
    invoiceTotals(hid),
  ]);

  const isCurrent = month === monthOf(today);
  const view = isCurrent ? await monthViewData(hid, accounts) : null;
  const [free, insights] = view ? await Promise.all([freeBalanceData(hid, accounts, view.cost.expected), insightsData(hid)]) : [null, []];
  const active = accounts.filter((a) => !a.archived);
  const cash = active.filter((a) => isCashType(a.type));
  const cards = active.filter((a) => a.type === "credit_card");
  const benefits = active.filter((a) => a.type === "benefit");
  const balance = cash.reduce((s, a) => s + a.balance, 0);
  const result = totals.income - totals.expense;
  const billsPaid = bills.filter((b) => b.paid).length;
  const billsOpen = bills.filter((b) => !b.paid);
  const overdue = billsOpen.filter((b) => b.date < today).length;
  const budgetRows = budgets
    .map((b) => {
      const spent = byCategory.find((c) => c.categoryId === b.categoryId);
      return { id: b.categoryId, limit: b.amount, spent: spent?.total ?? 0, name: spent?.name };
    })
    .filter((b) => b.name)
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit)
    .slice(0, 4);
  const hasData = history.some((h) => h.income || h.expense);

  return (
    <>
      <PageHeader title="Visão geral">
        <MonthNav month={month} basePath="/" />
      </PageHeader>

      {view ? (
        <MonthPanel v={view} />
      ) : (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Tile
            label="Saldo em contas"
            href="/contas"
            note={<>{cash.length} conta{cash.length === 1 ? "" : "s"} · <Link href="/patrimonio" className="font-medium text-primary">patrimônio {formatMoney(netWorth(active).net)}</Link></>}
          >
            <Money cents={balance} />
          </Tile>
          <Tile
            label="Receitas do mês"
            href={`/lancamentos?m=${month}&tipo=income`}
            note={totals.incomePending ? `${formatMoney(totals.incomePending)} a receber` : "tudo recebido"}
          >
            <Money cents={totals.income} />
          </Tile>
          <Tile
            label="Despesas do mês"
            href={`/lancamentos?m=${month}&tipo=expense`}
            note={totals.expensePending ? `${formatMoney(totals.expensePending)} a pagar` : "tudo pago"}
          >
            <Money cents={totals.expense} />
          </Tile>
          <Tile label="Resultado do mês" href={`/lancamentos?m=${month}`} note={result >= 0 ? "sobrou" : "faltou"}>
            <Money cents={result} signed />
          </Tile>
        </div>
      )}

      {free && (
        <section className="card mt-3">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div>
              <h2 className="text-xs text-muted">Saldo livre até {formatDate(free.until)}</h2>
              <p className="mt-1 text-2xl font-semibold"><Money cents={free.free} signed /></p>
            </div>
            <p className="text-sm text-muted">
              {free.free > 0
                ? <>dá para gastar <b className="tabular-nums text-text">{formatMoney(free.perDay)}</b> por dia nos próximos {free.days} {free.days === 1 ? "dia" : "dias"}</>
                : <span className="font-medium text-expense">faltam {formatMoney(-free.free)} para cobrir o que vence até lá</span>}
            </p>
          </div>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-primary">Como chegamos nesse valor</summary>
            <ul className="mt-2 space-y-1">
              <li className="flex justify-between gap-3"><span>Saldo em contas hoje</span><Money cents={free.cash} /></li>
              {free.due.map((c, i) => (
                <li key={i} className="flex justify-between gap-3 text-muted">
                  <span className="truncate">− {c.label} · {c.date < today ? <span className="text-expense">venceu em {formatDate(c.date)}</span> : `vence em ${formatDate(c.date)}`}</span>
                  <Money cents={c.amount} />
                </li>
              ))}
              {free.reserved > 0 && (
                <li className="flex justify-between gap-3 text-muted"><span>− Reservas guardadas nas contas (metas e provisões)</span><Money cents={free.reserved} /></li>
              )}
              <li className="flex justify-between gap-3 border-t border-border pt-1 font-medium"><span>Saldo livre</span><Money cents={free.free} signed /></li>
            </ul>
            <p className="mt-2 text-xs text-muted">
              {free.nextIncome
                ? `Vale até a véspera do próximo recebimento previsto (${free.nextIncome.label}, ${formatDate(free.nextIncome.date)}).`
                : "Sem recebimento previsto cadastrado, a conta vai até o fim do mês."}{" "}
              Compras no cartão entram pela fatura em aberto, uma única vez. Custos fixos que se repetem todo mês e ainda não
              caíram entram como previstos.
            </p>
          </details>
        </section>
      )}

      {benefits.length > 0 && (
        <section className="card mt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-xs text-muted">Vales para alimentação, combustível e refeições fora</h2>
            <Link href="/contas" className="text-sm font-medium text-primary">Ver vales</Link>
          </div>
          <p className="mt-1 text-2xl font-semibold"><Money cents={benefits.reduce((s, a) => s + a.balance, 0)} /></p>
          <p className="mt-1 text-sm text-muted">
            {benefits.map((a) => `${a.name} ${formatMoney(a.balance)}`).join(" · ")}
          </p>
          <p className="mt-1 text-xs text-muted">Não entra no saldo em contas nem na renda: é verba que cobre esses gastos.</p>
          <BenefitSpend benefits={benefits.map((a) => ({ id: a.id, name: a.name, balance: a.balance }))} today={todayISO()} />
        </section>
      )}

      {insights.length > 0 && (
        <section className="mt-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="h2">Alertas</h2>
            {insights.length > 3 && <Link href="/planejamento/alertas" className="text-sm font-medium text-primary">Ver os {insights.length}</Link>}
          </div>
          <InsightList items={insights.slice(0, 3)} />
        </section>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <section className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="h2">Contas do mês</h2>
            <Link href={`/contas-do-mes?m=${month}`} className="text-sm font-medium text-primary">Abrir checklist</Link>
          </div>
          {bills.length === 0 ? (
            <p className="text-sm text-muted">
              Nenhuma conta a pagar em {formatMonth(month).toLowerCase()}. Cadastre um lançamento como “não pago” ou
              “conta fixa” e ele aparece aqui.
            </p>
          ) : (
            <>
              <p className="mb-2 text-sm">
                <b>{billsPaid}</b> de <b>{bills.length}</b> pagas
                {billsOpen.length > 0 && (
                  <> · faltam <b className="tabular-nums">{formatMoney(billsOpen.reduce((s, b) => s + b.amount, 0))}</b></>
                )}
                {overdue > 0 && <span className="font-medium text-expense"> · {overdue} atrasada{overdue > 1 ? "s" : ""}</span>}
              </p>
              <Progress value={billsPaid} max={bills.length} />
            </>
          )}
        </section>

        <section className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="h2">Cartões</h2>
            <Link href="/contas" className="text-sm font-medium text-primary">Ver contas</Link>
          </div>
          {cards.length === 0 ? (
            <p className="text-sm text-muted">Nenhum cartão cadastrado.</p>
          ) : (
            <ul className="space-y-2">
              {cards.map((c) => {
                const current = invoiceMonthFor(today, c.closingDay ?? 1, c.dueDay ?? 10);
                const inv = invoices.find((i) => i.cardId === c.id && i.month === current);
                return (
                  <li key={c.id}>
                    <Link href={`/contas/${c.id}`} className="flex items-center justify-between gap-3 rounded-lg p-1 text-sm hover:bg-surface-2">
                      <span className="truncate">{c.name} <span className="text-xs text-muted">· fatura de {formatMonth(current, true)}</span></span>
                      <Money cents={(inv?.total ?? 0) - (inv?.paid ?? 0)} className="font-medium" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {!hasData ? (
        <div className="mt-3">
          <Empty>
            Ainda não há lançamentos.{" "}
            <NewTransactionButton className="font-medium text-primary underline">Registre o primeiro</NewTransactionButton>{" "}
            ou <Link className="font-medium text-primary underline" href="/importar">importe um extrato</Link>.
          </Empty>
        </div>
      ) : (
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <section className="card">
            <h2 className="h2 mb-3">Receitas e despesas · últimos 6 meses</h2>
            <MonthlyBars data={history} />
          </section>
          <section className="card">
            <h2 className="h2 mb-3">Despesas por categoria · {formatMonth(month, true)}</h2>
            {byCategory.length ? <CategoryBars data={byCategory.slice(0, 8)} month={month} /> : <p className="text-sm text-muted">Sem despesas neste mês.</p>}
          </section>
        </div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <section className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="h2">Orçamento</h2>
            <Link href={`/orcamento?m=${month}`} className="text-sm font-medium text-primary">Ajustar limites</Link>
          </div>
          {budgetRows.length === 0 ? (
            <p className="text-sm text-muted">Defina limites por categoria para acompanhar aqui.</p>
          ) : (
            <ul className="space-y-3">
              {budgetRows.map((b) => (
                <li key={b.id}>
                  <div className="mb-1 flex justify-between gap-3 text-sm">
                    <span className="truncate">{b.name}</span>
                    <span className="shrink-0 tabular-nums text-muted">
                      {formatMoney(b.spent)} de {formatMoney(b.limit)}
                    </span>
                  </div>
                  <Progress value={b.spent} max={b.limit} tone={b.spent > b.limit ? "expense" : b.spent > b.limit * 0.8 ? "warning" : "primary"} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="h2">Metas</h2>
            <Link href="/metas" className="text-sm font-medium text-primary">Ver metas</Link>
          </div>
          {goals.length === 0 ? (
            <p className="text-sm text-muted">Crie uma meta de economia para acompanhar o progresso.</p>
          ) : (
            <ul className="space-y-3">
              {goals.slice(0, 4).map((g) => (
                <li key={g.id}>
                  <div className="mb-1 flex justify-between gap-3 text-sm">
                    <span className="truncate">{g.name}</span>
                    <span className="shrink-0 tabular-nums text-muted">
                      {formatMoney(g.savedAmount)} de {formatMoney(g.targetAmount)}
                    </span>
                  </div>
                  <Progress value={g.savedAmount} max={g.targetAmount} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {recent.length > 0 && (
        <section className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="h2">Últimos lançamentos {month === monthOf(today) ? "" : `de ${formatMonth(month, true)}`}</h2>
            <Link href={`/lancamentos?m=${month}`} className="text-sm font-medium text-primary">Ver todos</Link>
          </div>
          <TxList rows={recent} groupByDay={false} />
        </section>
      )}
    </>
  );
}
