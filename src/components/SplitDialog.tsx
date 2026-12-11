"use client";

import { useEffect, useState, useTransition } from "react";
import { loadSplits, saveSplits } from "@/actions/splits";
import { centsToInput, formatMoney, parseMoney } from "@/lib/money";
import { Modal } from "./Modal";

export type SplitTarget = { id: string; description: string; amount: number };
type Row = { person: string; value: string; paid: boolean };

/** Divide um gasto entre pessoas: quem deve quanto. A parte que sobra é a sua. */
export function SplitDialog({ target, onClose }: { target: SplitTarget; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const [includeMe, setIncludeMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    loadSplits(target.id).then((r) => {
      if (!alive) return;
      setPeople(r.people);
      setRows(r.parts.length ? r.parts.map((p) => ({ person: p.person, value: centsToInput(p.amount), paid: p.paid })) : [{ person: "", value: "", paid: false }]);
    });
    return () => {
      alive = false;
    };
  }, [target.id]);

  const cents = (rows ?? []).map((r) => parseMoney(r.value) ?? 0);
  const others = cents.reduce((a, b) => a + b, 0);
  const mine = target.amount - others;

  function update(i: number, patch: Partial<Row>) {
    setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function splitEqually() {
    const n = rows!.length + (includeMe ? 1 : 0);
    const share = Math.floor(target.amount / n);
    // Os centavos que sobram ficam com você (ou com a primeira pessoa, se você não entra).
    const extra = includeMe ? 0 : target.amount - share * n;
    setRows((rs) => rs!.map((r, i) => ({ ...r, value: centsToInput(share + (i === 0 ? extra : 0)) })));
  }

  function save(parts: { person: string; amount: number }[]) {
    setError(null);
    start(async () => {
      const r = await saveSplits(target.id, parts);
      if (r.error) setError(r.error);
      else onClose();
    });
  }

  return (
    <Modal open onClose={onClose} title="Dividir gasto">
      <p className="text-sm">
        <span className="font-medium">{target.description}</span>
        <span className="text-muted"> · {formatMoney(target.amount)}</span>
      </p>
      {!rows ? (
        <p className="mt-4 text-sm text-muted">Carregando…</p>
      ) : (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save(rows.map((r, i) => ({ person: r.person, amount: cents[i] })));
          }}
        >
          <datalist id="split-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="flex items-center gap-2">
                <input
                  className="input min-w-0 flex-1"
                  placeholder="Nome da pessoa"
                  aria-label={`Pessoa ${i + 1}`}
                  list="split-people"
                  maxLength={40}
                  required
                  value={r.person}
                  onChange={(e) => update(i, { person: e.target.value })}
                />
                <input
                  className="input w-28 text-right"
                  placeholder="0,00"
                  aria-label={`Valor de ${r.person || `pessoa ${i + 1}`}`}
                  inputMode="decimal"
                  required
                  value={r.value}
                  onChange={(e) => update(i, { value: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Remover ${r.person || `pessoa ${i + 1}`}`}
                  onClick={() => setRows((rs) => (rs!.length > 1 ? rs!.filter((_, j) => j !== i) : [{ person: "", value: "", paid: false }]))}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm" onClick={() => setRows((rs) => [...rs!, { person: "", value: "", paid: false }])}>
              + Pessoa
            </button>
            <button type="button" className="btn btn-sm" onClick={splitEqually}>Dividir igualmente</button>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={includeMe} onChange={(e) => setIncludeMe(e.target.checked)} />
              Eu também entro na divisão
            </label>
          </div>
          <p className={`text-sm ${mine < 0 ? "text-expense" : "text-muted"}`}>
            {mine < 0
              ? `As partes passam do valor do gasto em ${formatMoney(-mine)}.`
              : `A receber: ${formatMoney(others)} · Sua parte: ${formatMoney(mine)}`}
          </p>
          {error && <p role="alert" className="text-sm text-expense">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              className="btn mr-auto"
              disabled={pending}
              onClick={() => {
                if (window.confirm("Desfazer a divisão deste gasto?")) save([]);
              }}
            >
              Não dividir
            </button>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={pending || mine < 0}>
              {pending ? "Salvando…" : "Salvar divisão"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
