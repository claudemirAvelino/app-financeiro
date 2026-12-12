"use client";

import { useState, useTransition } from "react";
import { deleteTransaction, saveTransaction } from "@/actions/transactions";
import type { TxType } from "@/db/schema";
import { centsToInput } from "@/lib/money";
import { Modal } from "./Modal";
import { useAppData } from "./AppData";
import { useFormAction } from "./useFormAction";

export type TxInitial = {
  id?: string;
  type?: TxType;
  amount?: number;
  description?: string;
  date?: string;
  accountId?: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  centerId?: string | null;
  paid?: boolean;
  notes?: string | null;
  paymentInfo?: string | null;
  invoiceMonth?: string | null;
  repeat?: "none" | "weekly" | "monthly" | "quarterly" | "semiannual" | "yearly";
  /** Parcela de uma compra parcelada: oferece apagar as seguintes. */
  installment?: boolean;
  /** Título opcional (ex.: "Pagar fatura"). */
  title?: string;
};

const TYPES: { value: TxType; label: string }[] = [
  { value: "expense", label: "Despesa" },
  { value: "income", label: "Receita" },
  { value: "transfer", label: "Transferência" },
];

export function TransactionDialog({ initial, onClose }: { initial: TxInitial; onClose: () => void }) {
  const { accounts, categories, centers, today, openSplit } = useAppData();
  const centerOptions = centers.filter((c) => !c.done || c.id === initial.centerId);
  const editing = Boolean(initial.id);
  const usable = accounts.filter((a) => !a.archived || a.id === initial.accountId || a.id === initial.toAccountId);
  const [type, setType] = useState<TxType>(initial.type ?? "expense");
  const [accountId, setAccountId] = useState(initial.accountId ?? usable[0]?.id ?? "");
  const [paid, setPaid] = useState(initial.paid ?? true);
  const [installments, setInstallments] = useState("1");
  const [repeat, setRepeat] = useState<string>(initial.repeat ?? "none");
  const { onSubmit, pending, error } = useFormAction(saveTransaction, onClose);
  const [deleting, startDelete] = useTransition();
  function remove(scope: "one" | "following") {
    const msg =
      scope === "following"
        ? "Excluir esta parcela e todas as seguintes?"
        : "Excluir este lançamento?";
    if (!initial.id || !window.confirm(msg)) return;
    startDelete(async () => {
      await deleteTransaction(initial.id!, scope);
      onClose();
    });
  }

  const account = usable.find((a) => a.id === accountId);
  const isCard = account?.type === "credit_card";
  const cats = categories.filter((c) => c.kind === type);
  const showPayment = type !== "transfer" && !isCard && (!paid || repeat !== "none" || initial.paymentInfo !== undefined);

  return (
    <Modal open onClose={onClose} title={initial.title ?? (editing ? "Editar lançamento" : "Novo lançamento")}>
      <form onSubmit={onSubmit} className="space-y-3">
        {initial.id && <input type="hidden" name="id" value={initial.id} />}
        {initial.invoiceMonth && <input type="hidden" name="invoiceMonth" value={initial.invoiceMonth} />}
        <input type="hidden" name="type" value={type} />
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1" role="tablist">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={type === t.value}
              onClick={() => setType(t.value)}
              className={`min-h-9 rounded-lg text-sm font-medium ${
                type === t.value ? "bg-surface shadow-sm" : "text-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="tx-amount">
              {installments !== "1" && type === "expense" && !editing ? "Valor total (R$)" : "Valor (R$)"}
            </label>
            <input
              id="tx-amount"
              name="amount"
              className="input text-base font-semibold"
              inputMode="decimal"
              placeholder="0,00"
              autoFocus={!editing}
              defaultValue={initial.amount ? centsToInput(initial.amount) : ""}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="tx-date">
              {paid || isCard ? "Data" : "Vencimento"}
            </label>
            <input id="tx-date" name="date" type="date" className="input" defaultValue={initial.date ?? today} required />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="tx-desc">Descrição</label>
          <input
            id="tx-desc"
            name="description"
            className="input"
            maxLength={200}
            placeholder={type === "transfer" ? "Transferência" : "Ex.: Mercado, aluguel, salário"}
            defaultValue={initial.description ?? ""}
            required={type !== "transfer"}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className={type === "transfer" ? "" : "col-span-2 sm:col-span-1"}>
            <label className="label" htmlFor="tx-account">{type === "transfer" ? "De" : "Conta / cartão"}</label>
            <select
              id="tx-account"
              name="accountId"
              className="input"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              required
            >
              {usable.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          {type === "transfer" ? (
            <div>
              <label className="label" htmlFor="tx-to">Para</label>
              <select id="tx-to" name="toAccountId" className="input" defaultValue={initial.toAccountId ?? ""} required>
                <option value="" disabled>Escolha…</option>
                {usable.filter((a) => a.id !== accountId).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="tx-cat">Categoria</label>
              <select id="tx-cat" name="categoryId" className="input" defaultValue={initial.categoryId ?? ""} key={type}>
                <option value="">Sem categoria</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {type !== "transfer" && centerOptions.length > 0 && (
          <div>
            <label className="label" htmlFor="tx-center">Centro de custo ou projeto (opcional)</label>
            <select id="tx-center" name="centerId" className="input" defaultValue={initial.centerId ?? ""}>
              <option value="">Nenhum</option>
              {centerOptions.map((c) => (
                <option key={c.id} value={c.id}>{c.kind === "project" ? `Projeto: ${c.name}` : c.name}</option>
              ))}
            </select>
          </div>
        )}

        {!isCard && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="paid" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="size-4 accent-primary" />
            {type === "income" ? "Já recebido" : type === "transfer" ? "Já realizada" : "Já pago"}
            {!paid && <span className="text-muted">— entra em “Contas do mês”</span>}
          </label>
        )}

        {!editing && type !== "transfer" && (
          <div className="grid grid-cols-2 gap-3">
            {type === "expense" && (
              <div>
                <label className="label" htmlFor="tx-inst">Parcelas</label>
                <input
                  id="tx-inst"
                  name="installments"
                  type="number"
                  min={1}
                  max={72}
                  className="input"
                  value={installments}
                  onChange={(e) => setInstallments(e.target.value)}
                  disabled={repeat !== "none"}
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor="tx-repeat">Repetir (conta fixa)</label>
              <select
                id="tx-repeat"
                name="repeat"
                className="input"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                disabled={type === "expense" && Number(installments) > 1}
              >
                <option value="none">Não repetir</option>
                <option value="monthly">Todo mês</option>
                <option value="weekly">Toda semana</option>
                <option value="quarterly">A cada 3 meses</option>
                <option value="semiannual">A cada 6 meses</option>
                <option value="yearly">Todo ano</option>
              </select>
            </div>
          </div>
        )}

        {showPayment && (
          <div>
            <label className="label" htmlFor="tx-pay">Como pagar (chave Pix, boleto, débito automático…)</label>
            <textarea
              id="tx-pay"
              name="paymentInfo"
              rows={2}
              maxLength={500}
              className="input py-2"
              placeholder="Ex.: Pix para Maria — CPF 000.000.000-00"
              defaultValue={initial.paymentInfo ?? ""}
            />
          </div>
        )}

        <details open={Boolean(initial.notes)}>
          <summary className="cursor-pointer text-xs text-muted">Observações</summary>
          <textarea name="notes" rows={2} maxLength={1000} className="input mt-1 py-2" defaultValue={initial.notes ?? ""} />
        </details>

        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {editing && (
            <div className="mr-auto flex flex-wrap gap-2">
              <button type="button" className="btn text-expense" disabled={deleting} onClick={() => remove("one")}>
                Excluir
              </button>
              {initial.type === "expense" && initial.amount ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => openSplit({ id: initial.id!, description: initial.description ?? "Gasto", amount: initial.amount! })}
                >
                  Dividir
                </button>
              ) : null}
              {initial.installment && (
                <button type="button" className="btn text-expense" disabled={deleting} onClick={() => remove("following")}>
                  Excluir esta e as próximas
                </button>
              )}
            </div>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
