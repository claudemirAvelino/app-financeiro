"use client";

import { useState, useTransition } from "react";
import { importJson, undoImport } from "@/actions/import";
import type { BatchOutput } from "@/lib/batch";

const GROUPS: { key: keyof BatchOutput; label: string }[] = [
  { key: "accounts", label: "Contas" }, { key: "categories", label: "Categorias" },
  { key: "rules", label: "Regras" }, { key: "transactions", label: "Lançamentos" },
];

/** Cola de JSON produzido por um assistente: primeiro confere, depois grava. */
export function JsonImport() {
  const [text, setText] = useState("");
  const [state, setState] = useState<{ dryRun: boolean; result: BatchOutput } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (dryRun: boolean) => {
    setError(null);
    start(async () => {
      const r = await importJson(text, dryRun);
      if ("error" in r) { setError(r.error); setState(null); } else { setState(r); if (!r.dryRun) setText(""); }
    });
  };
  const errors = state ? GROUPS.flatMap((g) => state.result[g.key].filter((x) => x.status === "error").map((x) => `${g.label} · item ${x.index + 1}: ${x.message}`)) : [];
  const willCreate = state ? GROUPS.reduce((s, g) => s + state.result[g.key].filter((x) => x.status === "created").length, 0) : 0;
  return (
    <div className="card max-w-xl space-y-3">
      <div>
        <label className="label" htmlFor="json-text">JSON com accounts, categories, rules e transactions (ou só a lista de lançamentos)</label>
        <textarea
          id="json-text" rows={6} className="input py-2 font-mono text-xs" value={text} spellCheck={false}
          onChange={(e) => { setText(e.target.value); setState(null); }}
          placeholder={'{"transactions":[{"ref":"nota-123","type":"expense","amountCents":15990,"date":"2027-01-05","description":"Mercado","account":"Conta"}]}'}
        />
      </div>
      {state && (
        <div className="rounded-xl bg-surface-2 p-3 text-sm" aria-live="polite">
          <p className="font-medium">{state.dryRun ? "Conferência (nada foi gravado ainda)" : "Importação concluída"}</p>
          <ul className="mt-1 text-xs text-muted">
            {GROUPS.filter((g) => state.result[g.key].length > 0).map((g) => {
              const list = state.result[g.key];
              const n = (s: string) => list.filter((x) => x.status === s).length;
              return <li key={g.key}>{g.label}: {n("created")} {state.dryRun ? "a criar" : "criados"} · {n("exists")} já existiam · {n("error")} com erro</li>;
            })}
          </ul>
          {errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-xs text-expense">
              {errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}
              {errors.length > 20 && <li>… e mais {errors.length - 20}</li>}
            </ul>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-expense">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => run(true)}>{pending ? "Conferindo…" : "Conferir"}</button>
        {state?.dryRun && willCreate > 0 && (
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(false)}>
            Gravar {willCreate} {willCreate === 1 ? "item" : "itens"}{errors.length > 0 ? " (os com erro ficam de fora)" : ""}
          </button>
        )}
      </div>
      <p className="text-xs text-muted">
        É o mesmo formato e a mesma validação da API. Itens com o mesmo <code>ref</code> não entram duas vezes.
      </p>
    </div>
  );
}

export type BatchRow = { id: string; label: string; when: string; count: number; undone: string | null; undoneCount: number | null };

export function ImportHistory({ batches }: { batches: BatchRow[] }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <>
      <ul className="max-w-2xl divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface text-sm">
        {batches.map((b) => (
          <li key={b.id} className="flex items-center gap-3 px-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{b.label}</span>
              <span className="text-xs text-muted">
                {b.when} · {b.count} {b.count === 1 ? "lançamento" : "lançamentos"}
                {b.undone && ` · desfeita em ${b.undone} (${b.undoneCount} removidos)`}
              </span>
            </span>
            {!b.undone && (
              <button
                type="button" className="btn btn-sm" disabled={pending}
                onClick={() => {
                  if (!window.confirm(`Desfazer esta importação? Os ${b.count} lançamentos criados por ela serão apagados, menos os que alguém editou depois.`)) return;
                  start(async () => {
                    const r = await undoImport(b.id);
                    setMessage("error" in r ? r.error : `${r.removed} removidos${r.kept ? ` · ${r.kept} mantidos por terem sido editados ou por estarem em mês fechado` : ""}.`);
                  });
                }}
              >
                Desfazer
              </button>
            )}
          </li>
        ))}
      </ul>
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
    </>
  );
}
