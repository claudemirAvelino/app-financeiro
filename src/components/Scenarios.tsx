"use client";

import { useState, useTransition } from "react";
import { addScenarioItem, createScenario, deleteScenario, removeScenarioItem, saveWorkHours, setScenarioActive } from "@/actions/plan";
import type { ScenarioItem } from "@/db/schema";
import { formatMonth } from "@/lib/dates";
import { formatMoney, parseMoney } from "@/lib/money";
import { compareScenario, describeItem, financingCost, hoursOfWork, type BaseMonth } from "@/lib/scenarios";
import { useFormAction } from "./useFormAction";

const PRESETS: { label: string; kind: ScenarioItem["kind"]; direction: "in" | "out"; hint: string }[] = [
  { label: "Compra parcelada", kind: "installments", direction: "out", hint: "Valor total da compra, dividido sem juros." },
  { label: "Financiamento ou empréstimo", kind: "financing", direction: "out", hint: "Valor do bem, entrada, juros ao mês e parcelas (tabela Price)." },
  { label: "Novo custo fixo", kind: "monthly", direction: "out", hint: "Assinatura, mensalidade, aluguel: valor por mês." },
  { label: "Cancelar assinatura / quitar dívida", kind: "monthly", direction: "in", hint: "Valor que deixa de sair todo mês." },
  { label: "Aumento de renda", kind: "monthly", direction: "in", hint: "Valor a mais por mês." },
  { label: "Redução de renda", kind: "monthly", direction: "out", hint: "Valor a menos por mês." },
  { label: "Gasto único (viagem, reforma, emergência, quitação)", kind: "once", direction: "out", hint: "Valor que sai de uma vez." },
  { label: "Entrada única (venda, bônus)", kind: "once", direction: "in", hint: "Valor que entra de uma vez." },
];

function itemAmount(item: ScenarioItem): string {
  if (item.kind === "installments") return formatMoney(item.total);
  if (item.kind === "financing") return `${formatMoney(item.principal)}${item.down ? ` (entrada ${formatMoney(item.down)})` : ""}`;
  return `${item.amount > 0 ? "+ " : "− "}${formatMoney(Math.abs(item.amount))}`;
}

function AddItem({ scenarioId, firstMonth }: { scenarioId: string; firstMonth: string }) {
  const [preset, setPreset] = useState(0);
  const { onSubmit, pending, error } = useFormAction(addScenarioItem, (form) => form.reset());
  const p = PRESETS[preset];
  return (
    <form onSubmit={onSubmit} className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-surface-2 p-3 sm:grid-cols-4">
      <input type="hidden" name="scenarioId" value={scenarioId} />
      <input type="hidden" name="kind" value={p.kind} />
      <input type="hidden" name="direction" value={p.direction} />
      <div className="col-span-2">
        <label className="label" htmlFor={`sc-type-${scenarioId}`}>O que simular</label>
        <select id={`sc-type-${scenarioId}`} className="input" value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
          {PRESETS.map((x, i) => <option key={x.label} value={i}>{x.label}</option>)}
        </select>
      </div>
      <div className="col-span-2">
        <label className="label" htmlFor={`sc-label-${scenarioId}`}>Descrição</label>
        <input id={`sc-label-${scenarioId}`} name="label" className="input" maxLength={60} placeholder="Ex.: Troca do carro" required />
      </div>
      <div>
        <label className="label" htmlFor={`sc-amount-${scenarioId}`}>{p.kind === "monthly" ? "Valor por mês (R$)" : p.kind === "financing" ? "Valor do bem (R$)" : "Valor (R$)"}</label>
        <input id={`sc-amount-${scenarioId}`} name="amount" className="input" inputMode="decimal" placeholder="0,00" required />
      </div>
      <div>
        <label className="label" htmlFor={`sc-start-${scenarioId}`}>{p.kind === "once" ? "Mês" : "Começa em"}</label>
        <input id={`sc-start-${scenarioId}`} name="start" type="month" className="input" defaultValue={firstMonth} required />
      </div>
      {p.kind === "monthly" && (
        <div>
          <label className="label" htmlFor={`sc-months-${scenarioId}`}>Por quantos meses</label>
          <input id={`sc-months-${scenarioId}`} name="months" type="number" min={1} max={480} className="input" placeholder="sem prazo" />
        </div>
      )}
      {(p.kind === "installments" || p.kind === "financing") && (
        <div>
          <label className="label" htmlFor={`sc-n-${scenarioId}`}>Parcelas</label>
          <input id={`sc-n-${scenarioId}`} name="n" type="number" min={1} max={480} className="input" required />
        </div>
      )}
      {p.kind === "financing" && (
        <>
          <div>
            <label className="label" htmlFor={`sc-down-${scenarioId}`}>Entrada (R$)</label>
            <input id={`sc-down-${scenarioId}`} name="down" className="input" inputMode="decimal" placeholder="0,00" />
          </div>
          <div>
            <label className="label" htmlFor={`sc-rate-${scenarioId}`}>Juros ao mês (%)</label>
            <input id={`sc-rate-${scenarioId}`} name="rate" className="input" inputMode="decimal" placeholder="Ex.: 1,49" required />
          </div>
        </>
      )}
      <p className="col-span-2 self-end text-xs text-muted sm:col-span-4">{p.hint}</p>
      {error && <p role="alert" className="col-span-2 text-sm text-expense sm:col-span-4">{error}</p>}
      <div className="col-span-2 sm:col-span-4">
        <button type="submit" className="btn btn-sm btn-primary" disabled={pending}>{pending ? "Adicionando…" : "Adicionar ao cenário"}</button>
      </div>
    </form>
  );
}

export type ScenarioView = { id: string; name: string; active: boolean; items: ScenarioItem[] };

export function ScenarioManager({ scenarios, base, startBalance }: { scenarios: ScenarioView[]; base: BaseMonth[]; startBalance: number }) {
  const { onSubmit, pending, error } = useFormAction(createScenario, (form) => form.reset());
  const [busy, start] = useTransition();
  const firstMonth = base[0]?.month ?? "";
  return (
    <div className="space-y-3">
      {scenarios.map((s) => {
        const c = compareScenario(base, s.items, startBalance);
        return (
          <article key={s.id} className={`card ${s.active ? "" : "opacity-70"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{s.name}</h3>
              <div className="flex gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-primary" checked={s.active} disabled={busy} onChange={(e) => start(() => setScenarioActive(s.id, e.target.checked))} />
                  Incluir na comparação
                </label>
                <button type="button" className="btn btn-sm text-expense" disabled={busy} onClick={() => { if (window.confirm(`Excluir o cenário "${s.name}"?`)) start(() => deleteScenario(s.id)); }}>
                  Excluir
                </button>
              </div>
            </div>
            {s.items.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Cenário vazio. Adicione o que quer testar.</p>
            ) : (
              <>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {s.items.map((it, i) => {
                    const fin = it.kind === "financing" ? financingCost(Math.max(0, it.principal - it.down), it.rateBpsMonth, it.n) : null;
                    return (
                      <li key={i} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                        <span className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                          <span className="block truncate font-medium">{it.label}</span>
                          <span className="text-xs text-muted">
                            {describeItem(it)} · a partir de {formatMonth(it.kind === "once" ? it.month : it.start, true)}
                            {fin && it.kind === "financing" && ` · total pago ${formatMoney(fin.total + it.down)}, sendo ${formatMoney(fin.interest)} de juros`}
                          </span>
                        </span>
                        <span className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
                          <span className="tabular-nums">{itemAmount(it)}</span>
                          <button type="button" className="btn btn-sm" aria-label={`Remover ${it.label}`} disabled={busy} onClick={() => start(() => removeScenarioItem(s.id, i))}>✕</button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-xs text-muted">
                  Sozinho, este cenário muda o resultado do período em <b className={c.totalImpact < 0 ? "text-expense" : "text-income"}>{formatMoney(c.totalImpact)}</b>
                  {c.minSimulated && <> · menor saldo {formatMoney(c.minSimulated.balance)} em {formatMonth(c.minSimulated.month, true)}</>}
                  {c.firstDeficit ? <> · <span className="text-expense">saldo negativo a partir de {formatMonth(c.firstDeficit, true)}</span></> : " · sem saldo negativo"}
                </p>
              </>
            )}
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-medium text-primary">Adicionar item</summary>
              <AddItem scenarioId={s.id} firstMonth={firstMonth} />
            </details>
          </article>
        );
      })}
      <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor="sc-new">Novo cenário</label>
          <input id="sc-new" name="name" className="input" maxLength={60} placeholder="Ex.: Trocar de carro em 2027" required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Criando…" : "Criar cenário"}</button>
        {error && <p role="alert" className="w-full text-sm text-expense">{error}</p>}
      </form>
    </div>
  );
}

/** Simulador rápido: nada é gravado, é só conta. */
export function QuickSimulator({ base, startBalance, monthlyIncome, workHours }: { base: BaseMonth[]; startBalance: number; monthlyIncome: number; workHours: number | null }) {
  const [amount, setAmount] = useState("");
  const [n, setN] = useState("1");
  const [rate, setRate] = useState("");
  const hours = useFormAction(saveWorkHours);
  const total = parseMoney(amount) ?? 0;
  const parts = Math.min(480, Math.max(1, Math.floor(Number(n)) || 1));
  const rateNum = Number(rate.replace(",", "."));
  const bps = Number.isFinite(rateNum) && rateNum > 0 ? Math.round(rateNum * 100) : 0;
  const first = base[0]?.month;
  const item: ScenarioItem | null = !first || total <= 0 ? null
    : bps > 0 ? { kind: "financing", label: "Compra", principal: total, down: 0, rateBpsMonth: bps, n: parts, start: first }
    : { kind: "installments", label: "Compra", total, n: parts, start: first };
  const cmp = item ? compareScenario(base, [item], startBalance) : null;
  const fin = bps > 0 ? financingCost(total, bps, parts) : null;
  const paid = fin ? fin.total : total;
  const h = hoursOfWork(paid, monthlyIncome, workHours ?? 0);
  const affected = cmp?.months.filter((m) => m.delta !== 0) ?? [];
  const worst = affected.reduce<typeof affected[number] | null>((a, m) => (!a || m.simulated < a.simulated ? m : a), null);
  return (
    <div className="card">
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="qs-amount">Valor da compra (R$)</label>
          <input id="qs-amount" className="input" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="qs-n">Parcelas</label>
          <input id="qs-n" className="input" type="number" min={1} max={480} value={n} onChange={(e) => setN(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="qs-rate">Juros ao mês (%)</label>
          <input id="qs-rate" className="input" inputMode="decimal" placeholder="0 = sem juros" value={rate} onChange={(e) => setRate(e.target.value)} />
        </div>
      </div>
      {cmp && (
        <div className="mt-4 space-y-1 text-sm" aria-live="polite">
          <p>
            {parts > 1 ? <>{parts} parcelas de <b>{formatMoney(fin ? fin.payment : Math.round(total / parts))}</b></> : <>À vista, <b>{formatMoney(total)}</b></>}
            {fin && <> · total pago <b>{formatMoney(fin.total)}</b>, sendo <b className="text-expense">{formatMoney(fin.interest)}</b> de juros</>}
            {!fin && parts > 1 && <> · sem juros informados</>}
          </p>
          {h !== null && <p>Custa <b>{h.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} horas</b> de trabalho (renda média de {formatMoney(monthlyIncome)} em {workHours} horas por mês).</p>}
          {worst && (
            <p>
              Mês mais apertado: {formatMonth(worst.month, true)}, com sobra de{" "}
              <b className={worst.simulated < 0 ? "text-expense" : ""}>{formatMoney(worst.simulated)}</b> (sem a compra seria {formatMoney(worst.base)}).
            </p>
          )}
          <p>
            {cmp.firstDeficit && !cmp.baseFirstDeficit
              ? <span className="font-medium text-expense">Com essa compra o saldo em contas fica negativo em {formatMonth(cmp.firstDeficit, true)}.</span>
              : cmp.firstDeficit
                ? <span className="text-expense">O saldo em contas já ficaria negativo em {formatMonth(cmp.baseFirstDeficit!, true)} mesmo sem a compra; com ela, em {formatMonth(cmp.firstDeficit, true)}.</span>
                : <>O saldo em contas continua positivo nos próximos {base.length} meses (menor valor: {formatMoney(cmp.minSimulated!.balance)} em {formatMonth(cmp.minSimulated!.month, true)}).</>}
          </p>
        </div>
      )}
      <form onSubmit={hours.onSubmit} className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <div>
          <label className="label" htmlFor="qs-hours">Horas que você trabalha por mês</label>
          <input id="qs-hours" name="workHours" type="number" min={1} max={744} className="input w-40" defaultValue={workHours ?? ""} placeholder="Ex.: 176" />
        </div>
        <button type="submit" className="btn" disabled={hours.pending}>{hours.pending ? "Salvando…" : "Salvar"}</button>
        {hours.error && <p role="alert" className="w-full text-sm text-expense">{hours.error}</p>}
      </form>
    </div>
  );
}
