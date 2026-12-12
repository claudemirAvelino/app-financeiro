import Link from "next/link";
import { isCashType } from "@/lib/accountTypes";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isUUID, ownedAccount } from "@/lib/guards";
import { getAccounts, invoiceTotals, listTransactions } from "@/lib/queries";
import { formatDate, formatMonth, isMonth, todayISO } from "@/lib/dates";
import { invoiceDueDate, invoiceLeft, invoiceMonthFor } from "@/lib/cards";
import { formatMoney } from "@/lib/money";
import { MonthNav } from "@/components/MonthNav";
import { TxList } from "@/components/TxList";
import { NewTransactionButton } from "@/components/AppData";
import { Empty, Money, PageHeader } from "@/components/ui";

export const metadata = { title: "Fatura" };

export default async function CardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const card = isUUID(id) ? await ownedAccount(user.householdId, id) : null;
  if (!card) notFound();
  if (card.type !== "credit_card") redirect(`/lancamentos?conta=${card.id}`);

  const today = todayISO();
  const m = (await searchParams).m;
  const month = typeof m === "string" && isMonth(m) ? m : invoiceMonthFor(today, card.closingDay ?? 1, card.dueDay ?? 10);
  const [rows, totals, accounts] = await Promise.all([
    listTransactions(user.householdId, { invoice: { accountId: card.id, month } }),
    invoiceTotals(user.householdId, { accountId: card.id, month }),
    getAccounts(user.householdId),
  ]);
  const total = totals[0]?.total ?? 0;
  const paid = totals[0]?.paid ?? 0;
  const left = invoiceLeft(total, paid);
  const due = invoiceDueDate(month, card.dueDay ?? 10);
  const firstCash = accounts.find((a) => !a.archived && isCashType(a.type));
  const purchases = rows.filter((r) => r.type !== "transfer");
  const payments = rows.filter((r) => r.type === "transfer");

  return (
    <>
      <p className="mb-1 text-sm"><Link href="/contas" className="text-primary">← Contas e cartões</Link></p>
      <PageHeader title={card.name}>
        <MonthNav month={month} basePath={`/contas/${card.id}`} label={`Fatura de ${formatMonth(month, true)}`} />
      </PageHeader>

      <section className="card mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-muted">Total da fatura · vence em {formatDate(due)}</p>
          <p className="text-2xl font-semibold"><Money cents={total} /></p>
          <p className="mt-1 text-sm">
            {total === 0 && paid === 0 ? (
              <span className="text-muted">Sem compras nesta fatura</span>
            ) : left <= 0 ? (
              <span className="text-income">✓ Fatura paga</span>
            ) : (
              <span className={due < today ? "font-medium text-expense" : "text-muted"}>
                {paid > 0 ? `Pago ${formatMoney(paid)} · falta ${formatMoney(left)}` : due < today ? "Vencida e ainda não paga" : "Em aberto"}
              </span>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <NewTransactionButton className="btn" initial={{ type: "expense", accountId: card.id }}>+ Compra</NewTransactionButton>
          {left > 0 && firstCash && (
            <NewTransactionButton
              initial={{
                type: "transfer", accountId: firstCash.id, toAccountId: card.id, amount: left, date: today,
                description: `Fatura ${card.name} · ${formatMonth(month, true)}`, invoiceMonth: month, title: "Pagar fatura",
              }}
            >
              Pagar fatura
            </NewTransactionButton>
          )}
        </div>
      </section>

      {purchases.length === 0 ? <Empty>Nenhuma compra nesta fatura.</Empty> : <TxList rows={purchases} />}
      {payments.length > 0 && (
        <>
          <h2 className="h2 mb-2 mt-6">Pagamentos</h2>
          <TxList rows={payments} groupByDay={false} />
        </>
      )}
    </>
  );
}
