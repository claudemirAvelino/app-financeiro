"use client";

import { useState, useTransition } from "react";
import { addRule, createApiKey, deleteApiKey, deleteCategory, deleteRule, renameHousehold, restoreFromBackup, saveCategory } from "@/actions/manage";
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

export function RuleManager({ rules }: { rules: { id: string; pattern: string; categoryName: string; fixed?: boolean; fixedInstallments?: boolean }[] }) {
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
                {r.fixed && <span className="text-muted"> · custo fixo{r.fixedInstallments && " (inclusive parcelado)"}</span>}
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

export function ApiKeyManager({ keys }: { keys: { id: string; name: string; lastUsed: string | null; canWrite: boolean; expires: string | null; expired: boolean }[] }) {
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div>
      {keys.length > 0 && (
        <ul className="mb-3 divide-y divide-border rounded-xl border border-border">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {k.name}{" "}
                <span className="text-xs text-muted">
                  · {k.canWrite ? "consulta e cadastro" : "só consulta"} · {k.lastUsed ? `usada em ${k.lastUsed}` : "nunca usada"}
                  {k.expires && <span className={k.expired ? "text-expense" : ""}> · {k.expired ? "venceu" : "vence"} em {k.expires}</span>}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-sm text-expense"
                onClick={() => {
                  if (window.confirm(`Revogar a chave "${k.name}"? Quem a usa perde o acesso na hora.`)) start(() => deleteApiKey(k.id));
                }}
              >
                Revogar
              </button>
            </li>
          ))}
        </ul>
      )}
      {created ? (
        <div className="rounded-xl bg-primary-soft p-3">
          <p className="mb-2 text-sm font-medium">Copie a chave agora — ela não será mostrada de novo.</p>
          <p className="mb-2 select-all break-all rounded-lg bg-surface p-2 font-mono text-xs">{created}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(created);
                  setCopied(true);
                } catch {
                  window.prompt("Copie:", created);
                }
              }}
            >
              {copied ? "Copiada ✓" : "Copiar chave"}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => { setCreated(null); setCopied(false); }}>Já guardei</button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            const name = String(fd.get("name") ?? "");
            const days = Number(fd.get("days")) || null;
            setError(null);
            start(async () => {
              const result = await createApiKey(name, { write: fd.get("scope") !== "read", days });
              if ("error" in result) setError(result.error);
              else {
                setCreated(result.key);
                form.reset();
              }
            });
          }}
        >
          <input name="name" className="input min-w-0 flex-1" placeholder="Nome da chave (ex.: Claude)" aria-label="Nome da chave" maxLength={60} required />
          <select name="scope" className="input w-auto" aria-label="Permissão" defaultValue="write">
            <option value="write">Consultar e cadastrar</option>
            <option value="read">Só consultar</option>
          </select>
          <select name="days" className="input w-auto" aria-label="Validade" defaultValue="">
            <option value="">Sem validade</option>
            <option value="30">Vale 30 dias</option>
            <option value="90">Vale 90 dias</option>
            <option value="365">Vale 1 ano</option>
          </select>
          <button type="submit" className="btn" disabled={pending}>Gerar chave</button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-expense">{error}</p>}
    </div>
  );
}

/** Restaura uma cópia completa. Só funciona numa família vazia, para nunca sobrescrever dados. */
export function RestoreForm() {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <details>
      <summary className="cursor-pointer text-xs font-medium text-primary">Restaurar uma cópia</summary>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setMessage(null);
          start(async () => {
            const r = await restoreFromBackup(fd);
            setMessage("error" in r ? { ok: false, text: r.error } : { ok: true, text: `Cópia restaurada: ${r.transactions} lançamentos em ${r.accounts} contas.` });
          });
        }}
      >
        <input name="file" type="file" accept=".json,application/json" className="input min-w-0 flex-1 py-2 file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:text-text" aria-label="Arquivo da cópia" required />
        <button type="submit" className="btn" disabled={pending}>{pending ? "Restaurando…" : "Restaurar"}</button>
      </form>
      <p className="mt-1 text-xs text-muted">
        A restauração só é aceita numa família sem nenhum lançamento (por exemplo, um cadastro novo); as contas e
        categorias criadas no cadastro dão lugar às da cópia. Os bancos precisam ser conectados de novo depois.
      </p>
      {message && <p role={message.ok ? "status" : "alert"} className={`mt-2 text-sm ${message.ok ? "text-income" : "text-expense"}`}>{message.text}</p>}
    </details>
  );
}
