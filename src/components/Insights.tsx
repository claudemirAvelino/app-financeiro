"use client";

import Link from "next/link";
import { useTransition } from "react";
import { dismissInsight, restoreInsights } from "@/actions/plan";
import type { Insight } from "@/lib/insights";

const TONE = { alert: "bg-expense", warn: "bg-warning", info: "bg-primary" } as const;
const NAME = { alert: "Atenção", warn: "Conferir", info: "Aviso" } as const;

export function InsightList({ items }: { items: Insight[] }) {
  const [pending, start] = useTransition();
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {items.map((x) => (
        <li key={x.key} className="flex items-start gap-3 px-3 py-3">
          <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${TONE[x.severity]}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium"><span className="sr-only">{NAME[x.severity]}: </span>{x.title}</p>
            <p className="mt-0.5 text-xs text-muted">{x.detail}</p>
            {x.href && <Link href={x.href} className="mt-1 inline-block text-xs font-medium text-primary">Ver detalhes</Link>}
          </div>
          <button type="button" className="btn btn-sm shrink-0" disabled={pending} onClick={() => start(() => dismissInsight(x.key))}>
            Dispensar
          </button>
        </li>
      ))}
    </ul>
  );
}

export function RestoreInsightsButton() {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(() => restoreInsights())}>
      Mostrar os dispensados de novo
    </button>
  );
}
