"use client";

import { useState, useTransition } from "react";
import { deleteAccount, saveAccount, setAccountArchived } from "@/actions/manage";
import type { AccountType } from "@/db/schema";
import { ACCOUNT_TYPE_LABEL } from "@/lib/defaults";
import { centsToInput } from "@/lib/money";
import { Modal } from "./Modal";
import { useFormAction } from "./useFormAction";

export type AccountInitial = {
  id?: string;
  name?: string;
  type?: AccountType;
  initialBalance?: number;
  closingDay?: number | null;
  dueDay?: number | null;
  creditLimit?: number | null;
  archived?: boolean;
  /** Saldo atual (para investimento, bem e dívida o formulário edita o valor de hoje). */
  balance?: number;
  pluggyAccountId?: string | null;
  purchaseValue?: number | null;
  purchasedOn?: string | null;
  warrantyUntil?: string | null;
  notes?: string | null;
};

export function AccountButton({
  initial = {},
  className = "btn",
  children,
}: {
  initial?: AccountInitial;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children}</button>
      {open && <AccountDialog initial={initial} onClose={() => setOpen(false)} />}
    </>
  );
}

function AccountDialog({ initial, onClose }: { initial: AccountInitial; onClose: () => void }) {
  const editing = Boolean(initial.id);
  const [type, setType] = useState<AccountType>(initial.type ?? "checking");
  const { onSubmit, pending, error } = useFormAction(saveAccount, onClose);
  const [busy, start] = useTransition();
  const isCard = type === "credit_card";
  const isWealth = type === "investment" || type === "asset" || type === "loan";
  const valueLabel = type === "loan" ? "Saldo devedor hoje (R$)" : type === "asset" ? "Valor estimado hoje (R$)" : "Valor investido hoje (R$)";
  // Na criação só aparecem os tipos do mesmo grupo de onde o botão foi aberto.
  const typeOptions = Object.entries(ACCOUNT_TYPE_LABEL).filter(([v]) =>
    initial.type && ["investment", "asset", "loan"].includes(initial.type) ? v === initial.type : !["investment", "asset", "loan"].includes(v),
  );
  return (
    <Modal open onClose={onClose} title={editing ? "Editar" : isCard ? "Novo cartão" : type === "investment" ? "Novo investimento" : type === "asset" ? "Novo bem" : type === "loan" ? "Nova dívida" : "Nova conta"}>
      <form onSubmit={onSubmit} className="space-y-3">
        {initial.id && <input type="hidden" name="id" value={initial.id} />}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="acc-name">Nome</label>
            <input id="acc-name" name="name" className="input" defaultValue={initial.name ?? ""} maxLength={60} placeholder={isCard ? "Ex.: Nubank" : "Ex.: Conta Itaú"} required autoFocus={!editing} />
          </div>
          <div>
            <label className="label" htmlFor="acc-type">Tipo</label>
            {editing ? (
              <>
                <input type="hidden" name="type" value={type} />
                <input id="acc-type" className="input" value={ACCOUNT_TYPE_LABEL[type]} disabled />
              </>
            ) : (
              <select id="acc-type" name="type" className="input" value={type} onChange={(e) => setType(e.target.value as AccountType)}>
                {typeOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            )}
          </div>
        </div>
        {isCard ? (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="acc-close">Dia do fechamento</label>
              <input id="acc-close" name="closingDay" type="number" min={1} max={31} className="input" defaultValue={initial.closingDay ?? ""} required />
            </div>
            <div>
              <label className="label" htmlFor="acc-due">Dia do vencimento</label>
              <input id="acc-due" name="dueDay" type="number" min={1} max={31} className="input" defaultValue={initial.dueDay ?? ""} required />
            </div>
            <div>
              <label className="label" htmlFor="acc-limit">Limite (R$)</label>
              <input id="acc-limit" name="creditLimit" className="input" inputMode="decimal" defaultValue={initial.creditLimit ? centsToInput(initial.creditLimit) : ""} />
            </div>
          </div>
        ) : isWealth ? (
          <div>
            <label className="label" htmlFor="acc-value">{valueLabel}</label>
            <input id="acc-value" name="currentValue" className="input" inputMode="decimal" defaultValue={initial.balance ? centsToInput(Math.abs(initial.balance)) : ""} placeholder="0,00" />
            <p className="mt-1 text-xs text-muted">
              {initial.pluggyAccountId
                ? "Esta conta vem do banco: o valor é atualizado a cada sincronização."
                : "Atualize quando o valor mudar; o histórico do patrimônio guarda a evolução."}
            </p>
            {type === "asset" && (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="label" htmlFor="acc-purchase">Valor de compra (R$)</label>
                  <input id="acc-purchase" name="purchaseValue" className="input" inputMode="decimal" defaultValue={initial.purchaseValue ? centsToInput(initial.purchaseValue) : ""} placeholder="0,00" />
                </div>
                <div>
                  <label className="label" htmlFor="acc-purchased">Comprado em</label>
                  <input id="acc-purchased" name="purchasedOn" type="date" className="input" defaultValue={initial.purchasedOn ?? ""} />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="label" htmlFor="acc-warranty">Garantia até</label>
                  <input id="acc-warranty" name="warrantyUntil" type="date" className="input" defaultValue={initial.warrantyUntil ?? ""} />
                </div>
              </div>
            )}
            <div className="mt-3">
              <label className="label" htmlFor="acc-notes">{type === "asset" ? "Nota fiscal, manutenções e anotações" : "Anotações"}</label>
              <textarea id="acc-notes" name="notes" rows={2} maxLength={2000} className="input py-2" defaultValue={initial.notes ?? ""} />
            </div>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="acc-initial">Saldo inicial (R$)</label>
            <input id="acc-initial" name="initialBalance" className="input" inputMode="decimal" defaultValue={initial.initialBalance ? centsToInput(initial.initialBalance) : ""} placeholder="0,00" />
            <p className="mt-1 text-xs text-muted">Quanto havia na conta antes do primeiro lançamento registrado aqui.</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {editing && (
            <div className="mr-auto flex gap-2">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => start(async () => { await setAccountArchived(initial.id!, !initial.archived); onClose(); })}
              >
                {initial.archived ? "Reativar" : "Arquivar"}
              </button>
              <button
                type="button"
                className="btn text-expense"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Excluir "${initial.name}" e TODOS os lançamentos dela? Não dá para desfazer.`)) return;
                  start(async () => { await deleteAccount(initial.id!); onClose(); });
                }}
              >
                Excluir
              </button>
            </div>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</button>
        </div>
      </form>
    </Modal>
  );
}
