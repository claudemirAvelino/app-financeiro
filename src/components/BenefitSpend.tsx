"use client";

import { useState } from "react";
import { spendBenefit } from "@/actions/transactions";
import { formatMoney } from "@/lib/money";
import { useFormAction } from "./useFormAction";

const KINDS = [
  { value: "mercado", label: "Mercado" },
  { value: "refeicao", label: "Refeição fora" },
  { value: "combustivel", label: "Combustível" },
  { value: "outro", label: "Outro" },
];

const chip =
  "cursor-pointer rounded-full border border-border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary";

/** Registro rápido de gasto pago com vale: vale, tipo e valor. */
export function BenefitSpend({ benefits, today }: { benefits: { id: string; name: string; balance: number }[]; today: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  const { onSubmit, pending, error } = useFormAction(spendBenefit, (form) => {
    const fd = new FormData(form);
    const name = benefits.find((b) => b.id === fd.get("accountId"))?.name ?? "vale";
    setSaved(`Gasto de R$ ${String(fd.get("amount"))} registrado em ${name} ✓`);
    (form.elements.namedItem("amount") as HTMLInputElement).value = "";
    (form.elements.namedItem("description") as HTMLInputElement).value = "";
  });
  return (
    <form onSubmit={onSubmit} onChange={() => setSaved(null)} className="mt-3 border-t border-border pt-3">
      <p className="text-sm font-medium">Registrar gasto com vale</p>
      <fieldset className="mt-2">
        <legend className="mb-1 text-xs text-muted">Qual vale</legend>
        <div className="flex flex-wrap gap-2">
          {benefits.map((b, i) => (
            <label key={b.id} className={chip}>
              <input type="radio" name="accountId" value={b.id} defaultChecked={i === 0} className="sr-only" />
              {b.name} <span className="opacity-75">· {formatMoney(b.balance)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-3">
        <legend className="mb-1 text-xs text-muted">Com o quê</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.map((k, i) => (
            <label key={k.value} className={chip}>
              <input type="radio" name="kind" value={k.value} defaultChecked={i === 0} className="sr-only" />
              {k.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="w-32">
          <span className="mb-1 block text-xs text-muted">Valor (R$)</span>
          <input name="amount" className="input text-right tabular-nums" inputMode="decimal" placeholder="0,00" required />
        </label>
        <label className="w-40">
          <span className="mb-1 block text-xs text-muted">Data</span>
          <input name="date" type="date" className="input" defaultValue={today} max={today} required />
        </label>
        <label className="min-w-40 flex-1">
          <span className="mb-1 block text-xs text-muted">Descrição (opcional)</span>
          <input name="description" className="input" maxLength={200} placeholder="Ex.: Posto, padaria" />
        </label>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Salvando…" : "Registrar"}</button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-expense">{error}</p>}
      {saved && <p role="status" className="mt-2 text-sm text-income">{saved}</p>}
    </form>
  );
}
