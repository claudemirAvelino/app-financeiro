"use client";

import { useOptimistic, useState, useTransition } from "react";
import { deleteRecurrence, saveRecurrence, setPaid } from "@/actions/transactions";
import type { TxRow } from "@/lib/queries";
import { formatDate } from "@/lib/dates";
import { centsToInput, formatMoney } from "@/lib/money";
import { FREQUENCY_LABEL } from "@/lib/defaults";
import type { Frequency } from "@/db/schema";
import { useAppData } from "./AppData";
import { Modal } from "./Modal";
import { useFormAction } from "./useFormAction";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm shrink-0"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          window.prompt("Copie:", text);
        }
      }}
    >
      {copied ? "Copiado ✓" : "Copiar"}
    </button>
  );
}

function BillItem({ bill }: { bill: TxRow }) {
  const { openTransaction, today } = useAppData();
  const [paid, setOptimisticPaid] = useOptimistic(bill.paid);
  const [, start] = useTransition();
  const overdue = !paid && bill.date < today;
  const verb = bill.type === "income" ? "recebido" : "pago";
  return (
    <li className="flex gap-3 px-3 py-3">
      <input
        type="checkbox"
        checked={paid}
        aria-label={`Marcar ${bill.description} como ${verb}`}
        onChange={(e) => {
          const next = e.target.checked;
          start(async () => {
            setOptimisticPaid(next);
            await setPaid(bill.id, next);
          });
        }}
        className="mt-0.5 size-6 shrink-0 cursor-pointer accent-primary"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <button
            type="button"
            className={`min-w-0 cursor-pointer truncate text-left text-sm font-medium hover:underline ${paid ? "text-muted line-through" : ""}`}
            title="Editar"
            onClick={() =>
              openTransaction({
                id: bill.id, type: bill.type, amount: bill.amount, description: bill.description, date: bill.date,
                accountId: bill.accountId, categoryId: bill.categoryId, paid: bill.paid, notes: bill.notes,
                paymentInfo: bill.paymentInfo, installment: Boolean(bill.installmentGroup),
              })
            }
          >
            {bill.description}
            {bill.installmentNumber && <span className="ml-1.5 text-xs font-normal">{bill.installmentNumber}/{bill.installmentTotal}</span>}
          </button>
          <span className={`shrink-0 text-sm font-semibold tabular-nums ${paid ? "text-muted" : ""}`}>{formatMoney(bill.amount)}</span>
        </div>
        <p className="text-xs text-muted">
          {paid ? <span className="text-income">✓ {verb}</span> : overdue ? <span className="font-medium text-expense">Venceu em {formatDate(bill.date)}</span> : <>Vence em {formatDate(bill.date)}</>}
          {" · "}{bill.accountName}
          {bill.categoryName && ` · ${bill.categoryName}`}
          {bill.recurrenceId && " · fixa ↻"}
        </p>
        {bill.paymentInfo?.trim() && (
          <div className="mt-1.5 flex items-start justify-between gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5">
            <p className="min-w-0 whitespace-pre-wrap break-words text-xs">
              <span className="text-muted">Como pagar: </span>
              {bill.paymentInfo}
            </p>
            <CopyButton text={bill.paymentInfo.trim()} />
          </div>
        )}
      </div>
    </li>
  );
}

export function BillList({ bills }: { bills: TxRow[] }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {bills.map((b) => <BillItem key={b.id} bill={b} />)}
    </ul>
  );
}

export type RecurrenceRow = {
  id: string;
  type: "income" | "expense";
  amount: number;
  description: string;
  paymentInfo: string | null;
  frequency: Frequency;
  categoryId: string | null;
  accountName: string;
  categoryName: string | null;
  matchPattern: string | null;
  variable: boolean;
  accountId: string;
};

export function RecurrenceList({ items }: { items: RecurrenceRow[] }) {
  const [editing, setEditing] = useState<RecurrenceRow | null>(null);
  return (
    <>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {items.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{r.description}</p>
              <p className="truncate text-xs text-muted">
                {FREQUENCY_LABEL[r.frequency]} · {r.accountName}
                {r.categoryName && ` · ${r.categoryName}`}
                {r.paymentInfo && ` · ${r.paymentInfo}`}
                {r.variable && " · varia todo mês"}
                {r.matchPattern && ` · baixa pelo extrato: “${r.matchPattern}”`}
              </p>
            </div>
            <span className={`shrink-0 text-sm font-semibold tabular-nums ${r.type === "income" ? "text-income" : ""}`}>
              {formatMoney(r.amount)}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(r)}>Editar</button>
          </li>
        ))}
      </ul>
      {editing && <RecurrenceDialog key={editing.id} item={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function RecurrenceDialog({ item, onClose }: { item: RecurrenceRow; onClose: () => void }) {
  const { categories } = useAppData();
  const { onSubmit, pending, error } = useFormAction(saveRecurrence, onClose);
  const [deleting, start] = useTransition();
  return (
    <Modal open onClose={onClose} title="Editar conta fixa">
      <form onSubmit={onSubmit} className="space-y-3">
        <input type="hidden" name="id" value={item.id} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="rec-amount">Valor (R$)</label>
            <input id="rec-amount" name="amount" className="input" inputMode="decimal" defaultValue={centsToInput(item.amount)} required />
          </div>
          <div>
            <label className="label" htmlFor="rec-cat">Categoria</label>
            <select id="rec-cat" name="categoryId" className="input" defaultValue={item.categoryId ?? ""}>
              <option value="">Sem categoria</option>
              {categories.filter((c) => c.kind === item.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="rec-desc">Descrição</label>
          <input id="rec-desc" name="description" className="input" defaultValue={item.description} maxLength={200} required />
        </div>
        <div>
          <label className="label" htmlFor="rec-pay">Como pagar (chave Pix, boleto, débito automático…)</label>
          <textarea id="rec-pay" name="paymentInfo" rows={2} maxLength={500} className="input py-2" defaultValue={item.paymentInfo ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="rec-match">{item.type === "income" ? "Recebe em partes? Texto que aparece no extrato" : "Texto que aparece no extrato (dá baixa sozinho)"}</label>
          <input id="rec-match" name="matchPattern" className="input" defaultValue={item.matchPattern ?? ""} maxLength={60} placeholder="ex.: JR SISTEMAS" />
          <p className="mt-1 text-xs text-muted">
            {item.type === "income"
              ? "Opcional. Cada lançamento do banco com esse texto abate o valor previsto do mês, mesmo vindo em vários Pix. A previsão fica só com o que falta e some quando o valor é atingido."
              : "Opcional. Quando o pagamento com esse texto aparecer no extrato (em conta ou no cartão), a conta do mês fica paga com o valor real."}
          </p>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="variable" defaultChecked={item.variable} className="mt-0.5 size-5 accent-primary" />
          <span>
            O valor muda todo mês (água, luz)
            <span className="block text-xs text-muted">O valor acima vira estimativa; o de cada mês você informa em Contas do mês.</span>
          </span>
        </label>
        <p className="text-xs text-muted">As mudanças valem para os próximos lançamentos ainda não pagos.</p>
        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn mr-auto text-expense"
            disabled={deleting}
            onClick={() => {
              if (!window.confirm("Encerrar esta conta fixa? Os lançamentos futuros ainda não pagos serão removidos.")) return;
              start(async () => {
                await deleteRecurrence(item.id);
                onClose();
              });
            }}
          >
            Encerrar
          </button>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</button>
        </div>
      </form>
    </Modal>
  );
}
