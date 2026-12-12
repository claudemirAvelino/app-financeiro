import Link from "next/link";
import { isCashType } from "@/lib/accountTypes";
import { requireUser } from "@/lib/auth";
import { fixedCardCosts, getAccounts, getRecurrences, invoiceTotals, listTransactions } from "@/lib/queries";
import { formatDate, formatMonth, monthEnd, monthStart, resolveMonth, todayISO } from "@/lib/dates";
import { invoiceDueDate, invoiceLeft } from "@/lib/cards";
import { formatMoney } from "@/lib/money";
import { MonthNav } from "@/components/MonthNav";
import { BillList, RecurrenceList } from "@/components/BillChecklist";
import { NewTransactionButton } from "@/components/AppData";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";

export const metadata = { title: "Contas do mês" };

export default async function BillsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const hid = user.householdId;
  const month = resolveMonth((await searchParams).m);
  const today = todayISO();
  const [all, accounts, invoices, recurrences, fixedCosts] = await Promise.all([
    listTransactions(hid, { from: monthStart(month), to: monthEnd(month), billsOnly: true }),
    getAccounts(hid),
    invoiceTotals(hid, { month }),
    getRecurrences(hid),
    fixedCardCosts(hid, month),
  ]);
  const fixedTotal = fixedCosts.reduce((s, f) => s + f.amount, 0);
  const byDue = [...all].sort((a, b) => Number(a.paid) - Number(b.paid) || a.date.localeCompare(b.date));
  const toPay = byDue.filter((b) => b.type === "expense");
  const toReceive = byDue.filter((b) => b.type === "income");
  const firstCash = accounts.find((a) => !a.archived && isCashType(a.type));
  const cardInvoices = accounts
    .filter((a) => a.type === "credit_card" && !a.archived)
    .map((card) => {
      const inv = invoices.find((i) => i.cardId === card.id);
      return { card, total: inv?.total ?? 0, paid: inv?.paid ?? 0, due: invoiceDueDate(month, card.dueDay ?? 10) };
    })
    .filter((i) => i.total > 0 || i.paid > 0);

  const invoicesDone = cardInvoices.filter((i) => invoiceLeft(i.total, i.paid) === 0).length;
  const totalItems = toPay.length + cardInvoices.length;
  const doneItems = toPay.filter((b) => b.paid).length + invoicesDone;
  const remaining =
    toPay.filter((b) => !b.paid).reduce((s, b) => s + b.amount, 0) +
    cardInvoices.reduce((s, i) => s + invoiceLeft(i.total, i.paid), 0);

  return (
    <>
      <PageHeader title="Contas do mês">
        <MonthNav month={month} basePath="/contas-do-mes" />
        <NewTransactionButton initial={{ type: "expense", paid: false, repeat: "monthly", date: today, title: "Nova conta a pagar" }}>
          + Nova conta
        </NewTransactionButton>
      </PageHeader>

      <section className="card mb-4">
        {totalItems === 0 ? (
          <p className="text-sm text-muted">Nada para pagar em {formatMonth(month).toLowerCase()}.</p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm">
                <b className="text-lg">{doneItems}</b> de <b className="text-lg">{totalItems}</b> contas pagas
              </p>
              <p className="text-sm text-muted">
                {remaining > 0 ? <>Falta pagar <b className="tabular-nums text-text">{formatMoney(remaining)}</b></> : "Tudo pago neste mês 🎉"}
              </p>
            </div>
            <Progress value={doneItems} max={totalItems} />
          </>
        )}
      </section>

      <h2 className="h2 mb-2">A pagar</h2>
      {toPay.length === 0 ? (
        <Empty>
          Nenhuma conta cadastrada para este mês. Use “+ Nova conta” para cadastrar aluguel, luz, internet, um Pix que
          você faz todo mês… e marque aqui conforme for pagando.
        </Empty>
      ) : (
        <BillList bills={toPay} />
      )}

      {cardInvoices.length > 0 && (
        <>
          <h2 className="h2 mb-2 mt-6">Faturas de cartão</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {cardInvoices.map(({ card, total, paid, due }) => {
              const left = invoiceLeft(total, paid);
              const done = left <= 0;
              return (
                <li key={card.id} className="flex items-center gap-3 px-3 py-3">
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded border text-sm ${done ? "border-primary bg-primary text-primary-fg" : "border-border"}`} aria-hidden>
                    {done ? "✓" : ""}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/contas/${card.id}?m=${month}`} className={`block truncate text-sm font-medium hover:underline ${done ? "text-muted line-through" : ""}`}>
                      Fatura {card.name}
                    </Link>
                    <p className="text-xs text-muted">
                      {done ? <span className="text-income">✓ paga</span> : due < today ? <span className="font-medium text-expense">Venceu em {formatDate(due)}</span> : <>Vence em {formatDate(due)}</>}
                      {paid > 0 && !done && ` · já pago ${formatMoney(paid)}`}
                    </p>
                  </div>
                  <Money cents={total} className={`text-sm font-semibold ${done ? "text-muted" : ""}`} />
                  {!done && firstCash && (
                    <NewTransactionButton
                      className="btn btn-sm"
                      initial={{
                        type: "transfer", accountId: firstCash.id, toAccountId: card.id, amount: left, date: today,
                        description: `Fatura ${card.name} · ${formatMonth(month, true)}`, invoiceMonth: month, title: "Pagar fatura",
                      }}
                    >
                      Pagar
                    </NewTransactionButton>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {fixedCosts.length > 0 && (
        <>
          <div className="mb-1 mt-6 flex items-baseline justify-between gap-2">
            <h2 className="h2">Custos fixos no cartão</h2>
            <Money cents={fixedTotal} className="text-sm font-semibold" />
          </div>
          <p className="mb-2 text-xs text-muted">
            Assinaturas, seguros e mensalidades que já estão dentro das faturas acima — não somam de novo.
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {fixedCosts.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{f.description}</p>
                  <p className="text-xs text-muted">
                    {f.card} · {formatDate(f.date)}
                    {f.category && ` · ${f.category}`}
                  </p>
                </div>
                <Money cents={f.amount} className="text-sm" />
              </li>
            ))}
          </ul>
        </>
      )}

      {toReceive.length > 0 && (
        <>
          <h2 className="h2 mb-2 mt-6">A receber</h2>
          <BillList bills={toReceive} />
        </>
      )}

      <h2 className="h2 mb-1 mt-8">Contas fixas</h2>
      <p className="mb-2 text-xs text-muted">Lançadas automaticamente todo período, com a forma de pagamento junto.</p>
      {recurrences.length === 0 ? (
        <Empty>Nenhuma conta fixa. Ao criar um lançamento, escolha “Repetir: todo mês”.</Empty>
      ) : (
        <RecurrenceList items={recurrences} />
      )}
    </>
  );
}
