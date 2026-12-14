import { isCashType } from "@/lib/accountTypes";
import { requireUser } from "@/lib/auth";
import {
  fixedCardCosts,
  getAccounts,
  getRecurrences,
  invoiceTotals,
  listTransactions,
  materializeRecurrences,
} from "@/lib/queries";
import { addMonthsToMonth, formatDate, formatMonth, monthEnd, monthStart, resolveMonth, todayISO } from "@/lib/dates";
import { invoiceDueDate, invoiceLeft } from "@/lib/cards";
import { formatMoney } from "@/lib/money";
import { MonthNav } from "@/components/MonthNav";
import { BillList, RecurrenceList } from "@/components/BillChecklist";
import { NewTransactionButton } from "@/components/AppData";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";
import { MainCosts, type MainCostRow } from "@/components/MainCosts";
import { settleInParts } from "@/lib/settle";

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
  // Pagamentos que já chegaram do banco quitam as contas fixas identificadas pelo extrato.
  // O layout também gera as contas fixas, mas roda em paralelo: garante que existam antes da baixa.
  await materializeRecurrences(hid);
  await settleInParts(hid);
  const nextMonth = addMonthsToMonth(month, 1);
  const [all, accounts, invoices, recurrences, fixedCosts, recurring, nextInvoices] = await Promise.all([
    listTransactions(hid, { from: monthStart(month), to: monthEnd(month), billsOnly: true }),
    getAccounts(hid),
    invoiceTotals(hid, { month }),
    getRecurrences(hid),
    fixedCardCosts(hid, month),
    listTransactions(hid, { from: monthStart(month), to: monthEnd(month), recurringOnly: true }),
    invoiceTotals(hid, { month: nextMonth }),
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

  // Principais custos: faturas que vencem no mês e as contas fixas de despesa (empréstimos primeiro).
  const isLoan = (d: string) => /emprest|financ|presta/i.test(d.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  const mainRows: MainCostRow[] = [
    ...cardInvoices.map(({ card, total, paid, due }): MainCostRow => ({
      kind: "invoice", key: card.id, label: `Fatura ${card.name}`, href: `/contas/${card.id}?m=${month}`, total,
      left: invoiceLeft(total, paid), due,
      nextOpen: Math.max(0, nextInvoices.find((i) => i.cardId === card.id)?.total ?? 0),
      nextLabel: `fatura de ${formatMonth(nextMonth, true)}`,
      pay: firstCash
        ? { fromAccountId: firstCash.id, toAccountId: card.id, invoiceMonth: month, description: `Fatura ${card.name} · ${formatMonth(month, true)}` }
        : null,
    })),
    ...recurrences
      .filter((r) => r.type === "expense")
      .sort((a, b) => Number(isLoan(b.description)) - Number(isLoan(a.description)) || b.amount - a.amount)
      .map((r): MainCostRow => {
        const mine = recurring.filter((t) => t.recurrenceId === r.id && t.type === "expense");
        const open = mine.filter((t) => !t.paid);
        const done = mine.filter((t) => t.paid);
        const onCard = done.find((t) => t.accountType === "credit_card");
        const first = open[0] ?? done[0];
        return {
          kind: "bill", key: r.id, label: r.description,
          pendingId: open[0]?.id ?? done.find((t) => t.bill && t.accountType !== "credit_card")?.id ?? null,
          date: first?.date ?? null,
          amount: open.length ? open[0].amount : done.reduce((s, t) => s + t.amount, 0),
          paid: open.length === 0 && done.length > 0,
          estimate: r.amount, variable: r.variable,
          paidNote: onCard ? `no cartão ${onCard.accountName} · entra na fatura` : null,
          accountName: first?.accountName ?? r.accountName,
        };
      }),
  ];

  const mainRecurrences = new Set(recurrences.filter((r) => r.type === "expense").map((r) => r.id));
  const otherToPay = toPay.filter((b) => !b.recurrenceId || !mainRecurrences.has(b.recurrenceId));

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

      {mainRows.length > 0 && <MainCosts rows={mainRows} monthLabel={formatMonth(month).split(" ")[0].toLowerCase()} />}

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

      <h2 className="h2 mb-2">{mainRows.length > 0 ? "Outras contas a pagar" : "A pagar"}</h2>
      {otherToPay.length === 0 ? (
        <Empty>
          {mainRows.length > 0
            ? "Nenhuma outra conta neste mês."
            : "Nenhuma conta cadastrada para este mês. Use “+ Nova conta” para cadastrar aluguel, luz, internet, um Pix que você faz todo mês… e marque aqui conforme for pagando."}
        </Empty>
      ) : (
        <BillList bills={otherToPay} />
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
