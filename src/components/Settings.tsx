"use client";

import { useState, useTransition } from "react";
import { addRule, deleteCategory, deleteRule, renameHousehold, saveCategory } from "@/actions/manage";
import { CATEGORY_COLORS } from "@/lib/defaults";
import type { CategoryKind } from "@/db/schema";
import { useAppData, type CategoryOption } from "./AppData";
import { Modal } from "./Modal";
import { useFormAction } from "./useFormAction";

export function HouseholdForm({ name }: { name: string }) {
  const [saved, setSaved] = useState(false);
  const { onSubmit, pending, error } = useFormAction(renameHousehold, () => setSaved(true));
  return (
    <form onSubmit={onSubmit} onChange={() => setSaved(false)} className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <label className="label" htmlFor="hh-name">Nome do grupo</label>
        <input id="hh-name" name="name" className="input" defaultValue={name} maxLength={60} required />
      </div>
      <button className="btn" type="submit" disabled={pending}>{saved ? "Salvo ✓" : "Salvar"}</button>
      {error && <p role="alert" className="w-full text-sm text-expense">{error}</p>}
    </form>
  );
}

export function CategoryManager() {
  const { categories } = useAppData();
  const [editing, setEditing] = useState<{ category?: CategoryOption; kind: CategoryKind } | null>(null);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(["expense", "income"] as const).map((kind) => (
        <div key={kind}>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium">{kind === "expense" ? "Despesas" : "Receitas"}</h3>
            <button type="button" className="btn btn-sm" onClick={() => setEditing({ kind })}>+ Categoria</button>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {categories.filter((c) => c.kind === kind).map((c) => (
              <li key={c.id}>
                <button type="button" className="chip cursor-pointer py-1 text-text hover:opacity-80" onClick={() => setEditing({ category: c, kind })}>
                  <span className="size-2.5 rounded-full" style={{ background: c.color }} aria-hidden />
                  {c.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {editing && <CategoryDialog key={editing.category?.id ?? editing.kind} {...editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CategoryDialog({ category, kind, onClose }: { category?: CategoryOption; kind: CategoryKind; onClose: () => void }) {
  const { onSubmit, pending, error } = useFormAction(saveCategory, onClose);
  const [color, setColor] = useState(category?.color ?? CATEGORY_COLORS[0]);
  const [deleting, start] = useTransition();
  return (
    <Modal open onClose={onClose} title={category ? "Editar categoria" : kind === "expense" ? "Nova categoria de despesa" : "Nova categoria de receita"}>
      <form onSubmit={onSubmit} className="space-y-3">
        {category && <input type="hidden" name="id" value={category.id} />}
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="color" value={color} />
        <div>
          <label className="label" htmlFor="cat-name">Nome</label>
          <input id="cat-name" name="name" className="input" defaultValue={category?.name ?? ""} maxLength={40} required autoFocus={!category} />
        </div>
        <div>
          <span className="label">Cor</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cor">
            {CATEGORY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                onClick={() => setColor(c)}
                className={`size-8 cursor-pointer rounded-full ${color === c ? "ring-2 ring-text ring-offset-2 ring-offset-surface" : ""}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-expense">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {category && (
            <button
              type="button"
              className="btn mr-auto text-expense"
              disabled={deleting}
              onClick={() => {
                if (!window.confirm(`Excluir "${category.name}"? Os lançamentos dela ficam sem categoria.`)) return;
                start(async () => { await deleteCategory(category.id); onClose(); });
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

export function RuleManager({ rules }: { rules: { id: string; pattern: string; categoryName: string }[] }) {
  const { categories } = useAppData();
  const { onSubmit, pending, error } = useFormAction(addRule, (form) => form.reset());
  const [, start] = useTransition();
  return (
    <div>
      {rules.length > 0 && (
        <ul className="mb-3 divide-y divide-border rounded-xl border border-border">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                contém <b>“{r.pattern}”</b> → {r.categoryName}
              </span>
              <button type="button" className="btn btn-sm" aria-label={`Remover regra ${r.pattern}`} onClick={() => start(() => deleteRule(r.id))}>
                Remover
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={onSubmit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input name="pattern" className="input" placeholder="Se a descrição contém… (ex.: UBER)" aria-label="Trecho da descrição" maxLength={80} required />
        <select name="categoryId" className="input" aria-label="Categoria" defaultValue="" required>
          <option value="" disabled>Classificar como…</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind === "expense" ? "despesa" : "receita"})</option>)}
        </select>
        <button type="submit" className="btn" disabled={pending}>Adicionar regra</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-expense">{error}</p>}
    </div>
  );
}
