"use client";

import { useState, useTransition } from "react";
import { deleteCenter, saveCenter } from "@/actions/plan";
import { centsToInput } from "@/lib/money";
import { Modal } from "./Modal";
import { useFormAction } from "./useFormAction";

export type CenterData = {
  id: string; name: string; kind: "center" | "project"; budget: number | null; startDate: string | null;
  endDate: string | null; progress: number | null; notes: string | null; done: boolean;
  partnerName: string | null; partnerShareBps: number | null; partnerPaid: number | null;
  salePrice: number | null; soldOn: string | null;
};

export function CenterButton({ center, kind, className = "btn btn-primary", children }: { center?: CenterData; kind: "center" | "project"; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children}</button>
      {open && <CenterDialog center={center} kind={center?.kind ?? kind} onClose={() => setOpen(false)} />}
    </>
  );
}

function CenterDialog({ center, kind, onClose }: { center?: CenterData; kind: "center" | "project"; onClose: () => void }) {
  const { onSubmit, pending, error } = useFormAction(saveCenter, onClose);
  const [deleting, start] = useTransition();
  const project = kind === "project";
  const what = project ? "projeto" : "centro de custo";
  return (
    <Modal open onClose={onClose} title={`${center ? "Editar" : "Novo"} ${what}`}>
      <form onSubmit={onSubmit} className="space-y-3">
        {center && <input type="hidden" name="id" value={center.id} />}
        <input type="hidden" name="kind" value={kind} />
        <div>
          <label className="label" htmlFor="ct-name">Nome</label>
          <input id="ct-name" name="name" className="input" maxLength={60} defaultValue={center?.name ?? ""} placeholder={project ? "Ex.: Reforma da cozinha" : "Ex.: Casa, Carro, Rex"} required autoFocus={!center} />
        </div>
        <div>
          <label className="label" htmlFor="ct-budget">{project ? "Orçamento total (R$)" : "Orçamento por mês (R$, opcional)"}</label>
          <input id="ct-budget" name="budget" className="input" inputMode="decimal" defaultValue={center?.budget ? centsToInput(center.budget) : ""} placeholder="0,00" />
        </div>
        {project && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="ct-start">Início</label>
                <input id="ct-start" name="startDate" type="date" className="input" defaultValue={center?.startDate ?? ""} />
              </div>
              <div>
                <label className="label" htmlFor="ct-end">Fim previsto</label>
                <input id="ct-end" name="endDate" type="date" className="input" defaultValue={center?.endDate ?? ""} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="ct-progress">Quanto já foi executado (%, pela sua avaliação)</label>
              <input id="ct-progress" name="progress" type="number" min={0} max={100} className="input" defaultValue={center?.progress ?? ""} />
            </div>
            <fieldset className="rounded-xl border border-border p-3">
              <legend className="px-1 text-xs text-muted">Em sociedade (opcional)</legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="label" htmlFor="ct-partner">Quem divide com você</label>
                  <input id="ct-partner" name="partnerName" className="input" maxLength={40} defaultValue={center?.partnerName ?? ""} placeholder="Ex.: Meu pai" />
                </div>
                <div>
                  <label className="label" htmlFor="ct-share">Parte dele (%)</label>
                  <input id="ct-share" name="partnerShare" className="input" inputMode="decimal" defaultValue={center?.partnerShareBps ? String(center.partnerShareBps / 100).replace(".", ",") : ""} placeholder="50" />
                </div>
                <div>
                  <label className="label" htmlFor="ct-ppaid">Pago direto por ele (R$)</label>
                  <input id="ct-ppaid" name="partnerPaid" className="input" inputMode="decimal" defaultValue={center?.partnerPaid ? centsToInput(center.partnerPaid) : ""} placeholder="0,00" />
                </div>
              </div>
              <p className="mt-2 text-xs text-muted">O que ele pagou sem passar pelas suas contas entra no custo total do projeto.</p>
            </fieldset>
            <fieldset className="rounded-xl border border-border p-3">
              <legend className="px-1 text-xs text-muted">Venda (opcional)</legend>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="ct-sale">Preço de venda (R$)</label>
                  <input id="ct-sale" name="salePrice" className="input" inputMode="decimal" defaultValue={center?.salePrice ? centsToInput(center.salePrice) : ""} placeholder="0,00" />
                </div>
                <div>
                  <label className="label" htmlFor="ct-sold">Vendido em</label>
                  <input id="ct-sold" name="soldOn" type="date" className="input" defaultValue={center?.soldOn ?? ""} />
                </div>
              </div>
              <p className="mt-2 text-xs text-muted">Sem a data, o preço é só uma estimativa para ver o lucro esperado.</p>
            </fieldset>
          </>
        )}
        <div>
          <label className="label" htmlFor="ct-notes">{project ? "Etapas, fornecedores e anotações" : "Anotações"}</label>
          <textarea id="ct-notes" name="notes" rows={3} maxLength={2000} className="input py-2" defaultValue={center?.notes ?? ""} />
        </div>
        {center && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="done" defaultChecked={center.done} className="size-4 accent-primary" />
            {project ? "Projeto concluído" : "Centro encerrado"} (some do formulário de lançamento)
          </label>
        )}
        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {center && (
            <button
              type="button" className="btn mr-auto text-expense" disabled={deleting}
              onClick={() => {
                if (!window.confirm(`Excluir "${center.name}"? Os lançamentos continuam existindo, só ficam sem ${what}.`)) return;
                start(async () => { await deleteCenter(center.id); onClose(); });
              }}
            >
              Excluir
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</button>
        </div>
      </form>
    </Modal>
  );
}
