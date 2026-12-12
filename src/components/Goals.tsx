"use client";

import { useState, useTransition } from "react";
import { contributeGoal, deleteGoal, saveGoal } from "@/actions/manage";
import { formatDate } from "@/lib/dates";
import { centsToInput, formatMoney } from "@/lib/money";
import { Modal } from "./Modal";
import { Progress } from "./ui";
import { useFormAction } from "./useFormAction";

export type Goal = { id: string; name: string; targetAmount: number; savedAmount: number; deadline: string | null; kind: "goal" | "provision"; heldInCash: boolean };

export function GoalButton({ goal, kind = "goal", className = "btn btn-primary", children }: { goal?: Goal; kind?: "goal" | "provision"; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children}</button>
      {open && <GoalDialog goal={goal} kind={goal?.kind ?? kind} onClose={() => setOpen(false)} />}
    </>
  );
}

function GoalDialog({ goal, kind, onClose }: { goal?: Goal; kind: "goal" | "provision"; onClose: () => void }) {
  const provision = kind === "provision";
  const { onSubmit, pending, error } = useFormAction(saveGoal, onClose);
  const [deleting, start] = useTransition();
  return (
    <Modal open onClose={onClose} title={provision ? (goal ? "Editar provisão" : "Nova provisão") : goal ? "Editar meta" : "Nova meta"}>
      <form onSubmit={onSubmit} className="space-y-3">
        {goal && <input type="hidden" name="id" value={goal.id} />}
        <input type="hidden" name="kind" value={kind} />
        <div>
          <label className="label" htmlFor="goal-name">Nome</label>
          <input id="goal-name" name="name" className="input" defaultValue={goal?.name ?? ""} placeholder={provision ? "Ex.: IPVA, IPTU, seguro do carro" : "Ex.: Reserva de emergência"} maxLength={80} required autoFocus={!goal} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="goal-target">{provision ? "Valor da despesa (R$)" : "Valor da meta (R$)"}</label>
            <input id="goal-target" name="targetAmount" className="input" inputMode="decimal" defaultValue={goal ? centsToInput(goal.targetAmount) : ""} required />
          </div>
          <div>
            <label className="label" htmlFor="goal-saved">Já guardado (R$)</label>
            <input id="goal-saved" name="savedAmount" className="input" inputMode="decimal" defaultValue={goal ? centsToInput(goal.savedAmount) : ""} placeholder="0,00" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="goal-deadline">{provision ? "Vence em" : "Prazo (opcional)"}</label>
          <input id="goal-deadline" name="deadline" type="date" className="input" defaultValue={goal?.deadline ?? ""} required={provision} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="heldInCash" defaultChecked={goal?.heldInCash ?? false} className="mt-0.5 size-4 accent-primary" />
          <span>
            O valor guardado está nas contas do dia a dia
            <span className="block text-xs text-muted">
              Marque se o dinheiro fica na conta corrente ou poupança: ele sai do saldo livre da tela inicial. Deixe desmarcado
              se está num investimento (caixinha, CDB), que já fica fora do saldo em contas.
            </span>
          </span>
        </label>
        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {goal && (
            <button
              type="button"
              className="btn mr-auto text-expense"
              disabled={deleting}
              onClick={() => {
                if (!window.confirm(`Excluir a meta "${goal.name}"?`)) return;
                start(async () => { await deleteGoal(goal.id); onClose(); });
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

export function GoalCard({ goal, monthsLeft }: { goal: Goal; monthsLeft: number | null }) {
  const { onSubmit, pending, error } = useFormAction(contributeGoal, (form) => form.reset());
  const left = Math.max(0, goal.targetAmount - goal.savedAmount);
  const pct = Math.min(100, Math.round((goal.savedAmount / goal.targetAmount) * 100));
  return (
    <li className="card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{goal.name}</p>
          <p className="text-xs text-muted">
            {goal.deadline ? `Até ${formatDate(goal.deadline)}` : "Sem prazo"}
          </p>
        </div>
        <GoalButton goal={goal} className="btn btn-sm">Editar</GoalButton>
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums">{formatMoney(goal.savedAmount)}</p>
      <p className="mb-2 text-xs text-muted">de {formatMoney(goal.targetAmount)} · {pct}%</p>
      <Progress value={goal.savedAmount} max={goal.targetAmount} />
      <p className="mt-2 text-xs text-muted">
        {left === 0
          ? goal.kind === "provision" ? "Valor completo reservado" : "Meta alcançada 🎉"
          : monthsLeft && monthsLeft > 0
            ? `Faltam ${formatMoney(left)} · guardando ${formatMoney(Math.ceil(left / monthsLeft))} por mês você chega lá`
            : goal.deadline && monthsLeft !== null && monthsLeft <= 0
              ? `Faltam ${formatMoney(left)} e o prazo é este mês ou já passou`
              : `Faltam ${formatMoney(left)}`}
        {goal.heldInCash && goal.savedAmount > 0 && " · reservado dentro do saldo em contas"}
      </p>
      <form onSubmit={onSubmit} className="mt-3 flex gap-2">
        <input name="id" type="hidden" value={goal.id} />
        <input name="amount" className="input min-w-0 flex-1" inputMode="decimal" placeholder="Valor" aria-label={`Valor para ${goal.name}`} required />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={pending}
          onClick={(e) => {
            (e.currentTarget.form!.elements.namedItem("direction") as HTMLInputElement).value = "in";
          }}
        >
          Guardar
        </button>
        <button
          type="submit"
          className="btn"
          disabled={pending}
          onClick={(e) => {
            (e.currentTarget.form!.elements.namedItem("direction") as HTMLInputElement).value = "out";
          }}
        >
          Retirar
        </button>
        <input type="hidden" name="direction" defaultValue="in" />
      </form>
      {error && <p role="alert" className="mt-1 text-sm text-expense">{error}</p>}
    </li>
  );
}
