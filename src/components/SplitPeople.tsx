"use client";

import { useOptimistic, useTransition } from "react";
import { setSplitPaid } from "@/actions/splits";
import { formatMoney } from "@/lib/money";
import { useAppData } from "./AppData";

type Item = {
  id: string;
  transactionId: string;
  description: string;
  date: string;
  amount: number;
  total: number;
  paid: boolean;
  paidAt: string | null;
};

function PaidCheck({ item, person }: { item: Item; person: string }) {
  const [pending, start] = useTransition();
  // Marca na hora, sem esperar o servidor responder.
  const [checked, setChecked] = useOptimistic(item.paid);
  return (
    <input
      type="checkbox"
      className="size-5 shrink-0 accent-[var(--primary)]"
      aria-label={`${person} pagou a parte de ${item.description}`}
      checked={checked}
      disabled={pending}
      onChange={(e) => {
        const paid = e.target.checked;
        start(async () => {
          setChecked(paid);
          await setSplitPaid(item.id, paid);
        });
      }}
    />
  );
}

/** Por pessoa: quanto ainda deve e cada parte, com o check de "já pagou". */
export function SplitPeople({ people }: { people: { person: string; open: number; items: Item[] }[] }) {
  const { openSplit } = useAppData();
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {people.map((p) => (
        <li key={p.person} className="card">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="truncate font-medium">{p.person}</h2>
            <p className={`shrink-0 text-sm font-semibold ${p.open ? "text-warning" : "text-income"}`}>
              {p.open ? `deve ${formatMoney(p.open)}` : "tudo pago"}
            </p>
          </div>
          <ul className="mt-2 divide-y divide-border">
            {p.items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2">
                <PaidCheck item={i} person={p.person} />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  title="Editar a divisão deste gasto"
                  onClick={() => openSplit({ id: i.transactionId, description: i.description, amount: i.total })}
                >
                  <span className={`block truncate text-sm ${i.paid ? "text-muted line-through" : ""}`}>{i.description}</span>
                  <span className="block truncate text-xs text-muted">
                    {i.date} · gasto de {formatMoney(i.total)}
                    {i.paid && i.paidAt && ` · pago em ${i.paidAt}`}
                  </span>
                </button>
                <span className={`shrink-0 text-sm font-semibold tabular-nums ${i.paid ? "text-muted" : ""}`}>{formatMoney(i.amount)}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
