import Link from "next/link";
import { isCashType } from "@/lib/accountTypes";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { bankConnections } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { pluggyConfigured } from "@/lib/pluggy/client";
import { NEEDS_RECONNECT } from "@/lib/pluggy/sync";
import { BankConnections } from "@/components/BankConnections";
import { getAccounts, invoiceTotals } from "@/lib/queries";
import { formatMonth, todayISO } from "@/lib/dates";
import { invoiceMonthFor } from "@/lib/cards";
import { ACCOUNT_TYPE_LABEL } from "@/lib/defaults";
import { formatMoney } from "@/lib/money";
import { AccountButton } from "@/components/AccountDialog";
import { BenefitSpend } from "@/components/BenefitSpend";
import { Empty, Money, PageHeader, Progress } from "@/components/ui";

export const metadata = { title: "Contas e cartões" };
// Conectar/sincronizar um banco espera a resposta do Pluggy.
export const maxDuration = 60;

const syncFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export default async function AccountsPage() {
  const user = await requireUser();
  const [accounts, invoices, connections] = await Promise.all([
    getAccounts(user.householdId),
    invoiceTotals(user.householdId),
    db.select().from(bankConnections).where(eq(bankConnections.householdId, user.householdId)).orderBy(asc(bankConnections.createdAt)),
  ]);
  const today = todayISO();
  const cash = accounts.filter((a) => isCashType(a.type));
  const cards = accounts.filter((a) => a.type === "credit_card");
  const benefits = accounts.filter((a) => a.type === "benefit");
  const total = cash.filter((a) => !a.archived).reduce((s, a) => s + a.balance, 0);

  return (
    <>
      <PageHeader title="Contas e cartões">
        <AccountButton initial={{ type: "checking" }}>+ Conta</AccountButton>
        <AccountButton initial={{ type: "credit_card" }} className="btn btn-primary">+ Cartão</AccountButton>
      </PageHeader>

      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="h2">Contas</h2>
        <p className="text-sm text-muted">Total <Money cents={total} signed className="ml-1 font-semibold" /></p>
      </div>
      {cash.length === 0 ? <Empty>Nenhuma conta cadastrada.</Empty> : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cash.map((a) => (
            <li key={a.id} className={`card ${a.archived ? "opacity-60" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{a.name}</p>
                  <p className="text-xs text-muted">{ACCOUNT_TYPE_LABEL[a.type]}{a.archived && " · arquivada"}</p>
                </div>
                <AccountButton className="btn btn-sm" initial={a}>Editar</AccountButton>
              </div>
              <p className="mt-3 text-2xl font-semibold"><Money cents={a.balance} signed /></p>
              <Link href={`/lancamentos?conta=${a.id}`} className="mt-2 inline-block text-sm font-medium text-primary">Ver lançamentos</Link>
            </li>
          ))}
        </ul>
      )}

      {benefits.length > 0 && (
        <>
          <div className="mb-2 mt-8 flex items-baseline justify-between">
            <h2 className="h2">Vales e benefícios</h2>
            <p className="text-sm text-muted">Total <Money cents={benefits.filter((a) => !a.archived).reduce((s, a) => s + a.balance, 0)} className="ml-1 font-semibold" /></p>
          </div>
          <p className="mb-2 text-xs text-muted">
            Verba para alimentação, combustível e refeições fora. Não entra no saldo em contas, na renda nem no patrimônio.
          </p>
          {benefits.some((a) => !a.archived) && (
            <div className="card mb-3 [&>form]:mt-0 [&>form]:border-0 [&>form]:pt-0">
              <BenefitSpend benefits={benefits.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, balance: a.balance }))} today={todayISO()} />
            </div>
          )}
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {benefits.map((a) => (
              <li key={a.id} className={`card ${a.archived ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{a.name}</p>
                    <p className="text-xs text-muted">{ACCOUNT_TYPE_LABEL[a.type]}{a.archived && " · arquivada"}</p>
                  </div>
                  <AccountButton className="btn btn-sm" initial={a}>Editar</AccountButton>
                </div>
                <p className="mt-3 text-2xl font-semibold"><Money cents={a.balance} signed /></p>
                <Link href={`/lancamentos?conta=${a.id}`} className="mt-2 inline-block text-sm font-medium text-primary">Ver lançamentos</Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="h2 mb-2 mt-8">Cartões de crédito</h2>
      {cards.length === 0 ? (
        <Empty>Cadastre seus cartões com o dia de fechamento e de vencimento para acompanhar as faturas e as parcelas.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => {
            const current = invoiceMonthFor(today, c.closingDay ?? 1, c.dueDay ?? 10);
            const inv = invoices.find((i) => i.cardId === c.id && i.month === current);
            const open = (inv?.total ?? 0) - (inv?.paid ?? 0);
            const used = Math.max(0, -c.balance);
            return (
              <li key={c.id} className={`card ${c.archived ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="text-xs text-muted">Fecha dia {c.closingDay} · vence dia {c.dueDay}{c.archived && " · arquivado"}</p>
                  </div>
                  <AccountButton className="btn btn-sm" initial={c}>Editar</AccountButton>
                </div>
                <p className="mt-3 text-xs text-muted">Fatura de {formatMonth(current, true)}</p>
                <p className="text-2xl font-semibold"><Money cents={open} /></p>
                {c.creditLimit ? (
                  <div className="mt-3">
                    <Progress value={used} max={c.creditLimit} tone={used > c.creditLimit * 0.8 ? "warning" : "primary"} />
                    <p className="mt-1 text-xs text-muted">
                      {formatMoney(used)} usados de {formatMoney(c.creditLimit)} (inclui parcelas futuras)
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-muted">Total em aberto com parcelas futuras: {formatMoney(used)}</p>
                )}
                <Link href={`/contas/${c.id}`} className="mt-2 inline-block text-sm font-medium text-primary">Ver faturas</Link>
              </li>
            );
          })}
        </ul>
      )}

      <h2 className="h2 mb-2 mt-8">Bancos conectados (Open Finance)</h2>
      <BankConnections
        configured={pluggyConfigured()}
        connections={connections.map((c) => ({
          id: c.id,
          name: c.connectorName,
          needsReconnect: NEEDS_RECONNECT.includes(c.status),
          lastSync: c.lastSyncAt ? syncFormat.format(c.lastSyncAt) : null,
          lastError: c.lastError,
          accounts: accounts.filter((a) => a.connectionId === c.id).map((a) => a.name),
        }))}
      />
    </>
  );
}
