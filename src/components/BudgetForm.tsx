"use client";

import { useState } from "react";
import { saveBudgets } from "@/actions/manage";
import { centsToInput, formatMoney } from "@/lib/money";
import { Progress } from "./ui";
import { useFormAction } from "./useFormAction";

export type BudgetRow = { categoryId: string; name: string; color: string; limit: number; spent: number };

export function BudgetForm({ rows }: { rows: BudgetRow[] }) {
  const [saved, setSaved] = useState(false);
  const { onSubmit, pending, error } = useFormAction(saveBudgets, () => setSaved(true));
  return (
    <form onSubmit={onSubmit} onChange={() => setSaved(false)}>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {rows.map((r) => {
          const over = r.limit > 0 && r.spent > r.limit;
          return (
            <li key={r.categoryId} className="grid grid-cols-[1fr_7.5rem] items-center gap-x-3 gap-y-1.5 px-3 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                <label htmlFor={`limit_${r.categoryId}`} className="truncate text-sm font-medium">{r.name}</label>
              </div>
              <input
                id={`limit_${r.categoryId}`}
                name={`limit_${r.categoryId}`}
                className="input text-right tabular-nums"
                inputMode="decimal"
                placeholder="Sem limite"
                defaultValue={r.limit ? centsToInput(r.limit) : ""}
              />
              <div className="col-span-2">
                {r.limit > 0 && <Progress value={r.spent} max={r.limit} tone={over ? "expense" : r.spent > r.limit * 0.8 ? "warning" : "primary"} />}
                <p className={`mt-1 text-xs ${over ? "font-medium text-expense" : "text-muted"}`}>
                  Gasto no mês: {formatMoney(r.spent)}
                  {r.limit > 0 && (over ? ` · passou ${formatMoney(r.spent - r.limit)}` : ` · restam ${formatMoney(r.limit - r.spent)}`)}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-3 text-sm text-expense">{error}</p>}
      <div className="mt-4 flex items-center justify-end gap-3">
        {saved && <span className="text-sm text-income">Limites salvos ✓</span>}
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar limites"}</button>
      </div>
    </form>
  );
}
