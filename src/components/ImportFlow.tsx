"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { confirmImport, previewImport, type PreviewRow } from "@/actions/import";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { useAppData } from "./AppData";

type Row = PreviewRow & { selected: boolean };

export function ImportFlow() {
  const { accounts, categories } = useAppData();
  const usable = accounts.filter((a) => !a.archived);
  const [accountId, setAccountId] = useState(usable[0]?.id ?? "");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ imported: number; ignored: number } | null>(null);
  const [pending, start] = useTransition();

  const isCard = accounts.find((a) => a.id === accountId)?.type === "credit_card";

  function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    setFileName(file instanceof File ? file.name : "");
    setError(null);
    setDone(null);
    start(async () => {
      const result = await previewImport(fd);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSkipped(result.skipped);
      setRows(result.rows.map((r) => ({ ...r, selected: !r.duplicate && !r.similar })));
    });
  }

  function confirm() {
    if (!rows) return;
    const selected = rows.filter((r) => r.selected);
    setError(null);
    start(async () => {
      const result = await confirmImport(
        accountId,
        selected.map(({ hash, date, description, amount, categoryId }) => ({ hash, date, description, amount, categoryId })),
        fileName,
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setDone(result);
      setRows(null);
    });
  }

  function update(i: number, patch: Partial<Row>) {
    setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  if (usable.length === 0) {
    return <p className="text-sm text-muted">Cadastre uma conta ou cartão antes de importar. <Link className="text-primary underline" href="/contas">Ir para contas</Link></p>;
  }

  if (rows) {
    const selected = rows.filter((r) => r.selected);
    const dup = rows.filter((r) => r.duplicate).length;
    const sim = rows.filter((r) => r.similar).length;
    return (
      <div>
        <div className="card mb-3 text-sm">
          <p>
            <b>{rows.length}</b> lançamentos encontrados no arquivo
            {skipped > 0 && <> · {skipped} linha{skipped > 1 ? "s" : ""} ignorada{skipped > 1 ? "s" : ""} (sem data ou valor)</>}
          </p>
          {dup > 0 && <p className="text-muted">{dup} já {dup > 1 ? "foram importados" : "foi importado"} antes e {dup > 1 ? "ficaram desmarcados" : "ficou desmarcado"}.</p>}
          {sim > 0 && <p className="text-warning">{sim} {sim > 1 ? "parecem" : "parece"} repetir lançamento que já existe nesta conta (mesma data e valor) — confira antes de marcar.</p>}
        </div>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {rows.map((r, i) => (
            <li key={r.hash} className={`grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 ${r.selected ? "" : "opacity-60"}`}>
              <input
                type="checkbox"
                className="size-5 cursor-pointer accent-primary"
                checked={r.selected}
                onChange={(e) => update(i, { selected: e.target.checked })}
                aria-label={`Importar ${r.description}`}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{r.description}</p>
                <p className="text-xs text-muted">
                  {formatDate(r.date)}
                  {r.duplicate && " · já importado"}
                  {r.similar && <span className="text-warning"> · possível repetido</span>}
                </p>
              </div>
              <span className={`text-sm font-semibold tabular-nums ${r.amount > 0 ? "text-income" : ""}`}>
                {r.amount > 0 ? "+ " : "− "}{formatMoney(Math.abs(r.amount))}
              </span>
              <select
                className="input col-span-2 col-start-2 min-h-8 text-xs sm:max-w-xs"
                value={r.categoryId ?? ""}
                onChange={(e) => update(i, { categoryId: e.target.value || null })}
                aria-label={`Categoria de ${r.description}`}
              >
                <option value="">Sem categoria</option>
                {categories.filter((c) => c.kind === (r.amount < 0 ? "expense" : "income")).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="mt-3 text-sm text-expense">{error}</p>}
        <div className="sticky bottom-20 mt-4 flex justify-end gap-2 lg:bottom-4">
          <button type="button" className="btn" onClick={() => setRows(null)}>Voltar</button>
          <button type="button" className="btn btn-primary shadow-lg" disabled={pending || selected.length === 0} onClick={confirm}>
            {pending ? "Importando…" : `Importar ${selected.length} lançamento${selected.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={upload} className="card max-w-xl space-y-3">
      {done && (
        <p className="rounded-xl bg-primary-soft p-3 text-sm">
          <b>{done.imported}</b> lançamento{done.imported === 1 ? "" : "s"} importado{done.imported === 1 ? "" : "s"}
          {done.ignored > 0 && ` · ${done.ignored} já existia${done.ignored === 1 ? "" : "m"}`}.{" "}
          <Link href="/lancamentos" className="font-medium text-primary underline">Ver lançamentos</Link>
        </p>
      )}
      <div>
        <label className="label" htmlFor="imp-account">Conta ou cartão do extrato</label>
        <select id="imp-account" name="accountId" className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {usable.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="imp-file">Arquivo OFX ou CSV</label>
        <input id="imp-file" name="file" type="file" accept=".ofx,.qfx,.csv,.txt" className="input py-2 file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:text-text" required />
      </div>
      <label className="flex items-start gap-2 text-sm" key={String(isCard)}>
        <input type="checkbox" name="invert" defaultChecked={false} className="mt-0.5 size-4 accent-primary" />
        <span>
          Inverter sinal dos valores
          <span className="block text-xs text-muted">
            Marque se no arquivo as compras vêm como valor positivo (comum em CSV de fatura de cartão).
          </span>
        </span>
      </label>
      {error && <p role="alert" className="text-sm text-expense">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Lendo arquivo…" : "Ler arquivo"}</button>
    </form>
  );
}
