"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { setBillAmount, setPaid } from "@/actions/transactions";
import { formatDate } from "@/lib/dates";
import { centsToInput, formatMoney } from "@/lib/money";
import { NewTransactionButton, useAppData } from "./AppData";

export type MainCostRow =
  | {
      kind: "invoice";
      key: string;
      label: string;
      href: string;
      total: number;
      left: number;
      due: string;
      /** Fatura seguinte, ainda aberta: quanto já foi comprado. */
      nextOpen: number;
      nextLabel: string;
      pay: { fromAccountId: string; toAccountId: string; invoiceMonth: string; description: string } | null;
    }
  | {
      kind: "bill";
      key: string;
      label: string;
      /** Previsão do mês ainda não paga. */
      pendingId: string | null;
      date: string | null;
      amount: number;
      paid: boolean;
      /** Valor cadastrado na conta fixa (estimativa, quando varia). */
      estimate: number;
      variable: boolean;
      /** Onde foi pago (ex.: "no cartão c6, entra na fatura"). */
      paidNote: string | null;
      accountName: string;
    };

function BillRow({ row }: { row: Extract<MainCostRow, { kind: "bill" }> }) {
  const { today } = useAppData();
  const [paid, setOptimisticPaid] = useOptimistic(row.paid);
  const [pending, start] = useTransition();
  const [value, setValue] = useState(centsToInput(row.amount));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const overdue = !paid && row.date !== null && row.date < today;
  const estimated = row.variable && !paid && row.pendingId !== null && row.amount === row.estimate;
  const changed = value !== centsToInput(row.amount);
  return (
    <li className="flex gap-3 px-3 py-3">
      {row.pendingId ? (
        <input
          type="checkbox"
          checked={paid}
          aria-label={`Marcar ${row.label} como paga`}
          onChange={(e) => {
            const next = e.target.checked;
            start(async () => {
              setOptimisticPaid(next);
              await setPaid(row.pendingId!, next);
            });
          }}
          className="mt-0.5 size-6 shrink-0 cursor-pointer accent-primary"
        />
      ) : (
        <span
          className={`flex size-6 shrink-0 items-center justify-center rounded border text-sm ${paid ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
          aria-hidden
        >
          {paid ? "✓" : ""}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className={`min-w-0 text-sm font-medium ${paid ? "text-muted line-through" : ""}`}>
            {row.label}
            {row.variable && <span className="ml-1.5 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] font-normal text-muted no-underline">varia todo mês</span>}
          </p>
          <span className={`shrink-0 text-sm font-semibold tabular-nums ${paid ? "text-muted" : ""}`}>
            {row.pendingId || paid ? formatMoney(row.amount) : "—"}
          </span>
        </div>
        <p className="text-xs text-muted">
          {paid ? (
            <span className="text-income">✓ paga{row.paidNote ? ` ${row.paidNote}` : ""}</span>
          ) : !row.pendingId ? (
            "sem conta lançada neste mês"
          ) : overdue ? (
            <span className="font-medium text-expense">Venceu em {formatDate(row.date!)}</span>
          ) : (
            <>Vence em {formatDate(row.date!)}</>
          )}
          {" · "}{row.accountName}
          {estimated && <span className="text-warning"> · valor estimado, informe o da conta</span>}
        </p>
        {row.pendingId && !paid && (
          <form
            className="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const r = await setBillAmount(row.pendingId!, value);
                if (r.error) setError(r.error);
                else setSaved(true);
              });
            }}
          >
            <label className="text-xs text-muted" htmlFor={`v-${row.key}`}>Valor deste mês R$</label>
            <input
              id={`v-${row.key}`}
              className="input h-8 w-28 py-1 text-sm"
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setSaved(false);
              }}
            />
            <button type="submit" className="btn btn-sm" disabled={pending || !changed}>
              {pending ? "Salvando…" : "Salvar"}
            </button>
            {saved && !changed && <span className="text-xs text-income">✓ salvo</span>}
            {error && <span role="alert" className="text-xs text-expense">{error}</span>}
          </form>
        )}
      </div>
    </li>
  );
}

function InvoiceRow({ row }: { row: Extract<MainCostRow, { kind: "invoice" }> }) {
  const { today } = useAppData();
  const done = row.left <= 0;
  return (
    <li className="flex items-center gap-3 px-3 py-3">
      <span
        className={`flex size-6 shrink-0 items-center justify-center rounded border text-sm ${done ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
        aria-hidden
      >
        {done ? "✓" : ""}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <Link href={row.href} className={`min-w-0 text-sm font-medium hover:underline ${done ? "text-muted line-through" : ""}`}>
            {row.label}
          </Link>
          <span className={`shrink-0 text-sm font-semibold tabular-nums ${done ? "text-muted" : ""}`}>{formatMoney(row.total)}</span>
        </div>
        <p className="text-xs text-muted">
          {done ? <span className="text-income">✓ paga</span> : row.due < today ? <span className="font-medium text-expense">Venceu em {formatDate(row.due)}</span> : <>Vence em {formatDate(row.due)}</>}
          {!done && row.left < row.total && ` · falta ${formatMoney(row.left)}`}
          {row.nextOpen > 0 && <> · {row.nextLabel} em aberto: {formatMoney(row.nextOpen)}</>}
        </p>
      </div>
      {!done && row.pay && (
        <NewTransactionButton
          className="btn btn-sm"
          initial={{
            type: "transfer", accountId: row.pay.fromAccountId, toAccountId: row.pay.toAccountId, amount: row.left, date: today,
            description: row.pay.description, invoiceMonth: row.pay.invoiceMonth, title: "Pagar fatura",
          }}
        >
          Pagar
        </NewTransactionButton>
      )}
    </li>
  );
}

/** Topo de Contas do mês: faturas, empréstimos, financiamento, água, luz, internet… com valor e situação. */
export function MainCosts({ rows, monthLabel }: { rows: MainCostRow[]; monthLabel: string }) {
  const { today } = useAppData();
  const total = rows.reduce((s, r) => s + (r.kind === "invoice" ? r.total : r.amount), 0);
  const left = rows.reduce((s, r) => s + (r.kind === "invoice" ? r.left : r.paid || !r.pendingId ? 0 : r.amount), 0);
  return (
    <section className="mb-6">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="h2">Principais custos de {monthLabel}</h2>
        <p className="text-sm text-muted">
          total <b className="tabular-nums text-text">{formatMoney(total)}</b> · falta{" "}
          <b className={`tabular-nums ${left > 0 ? "text-expense" : "text-income"}`}>{formatMoney(left)}</b>
        </p>
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {rows.map((r) => (r.kind === "invoice" ? <InvoiceRow key={r.key} row={r} /> : <BillRow key={r.key} row={r} />))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Água e luz mudam todo mês: quando a conta chegar, informe o valor. Quando o pagamento aparece no extrato, a conta
          fica paga sozinha com o valor real.
        </p>
        <NewTransactionButton
          className="btn btn-sm"
          initial={{ type: "expense", paid: false, repeat: "monthly", date: today, title: "Novo custo principal" }}
        >
          + Adicionar custo
        </NewTransactionButton>
      </div>
    </section>
  );
}
