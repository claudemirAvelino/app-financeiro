"use client";

import { useTransition } from "react";
import { setPaid } from "@/actions/transactions";
import type { TxRow } from "@/lib/queries";
import { formatDayLabel } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { useAppData } from "./AppData";

function PayButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-sm"
      disabled={pending}
      onClick={(e) => {
        e.stopPropagation();
        start(() => setPaid(id, true));
      }}
    >
      {pending ? "…" : label}
    </button>
  );
}

export function TxList({ rows, groupByDay = true }: { rows: TxRow[]; groupByDay?: boolean }) {
  const { openTransaction, openSplit, today } = useAppData();
  const groups: { day: string; items: TxRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (groupByDay && last?.day === r.date) last.items.push(r);
    else if (!groupByDay && last) last.items.push(r);
    else groups.push({ day: r.date, items: [r] });
  }
  return (
    <div className="space-y-4">
      {groups.map((g, gi) => (
        <section key={groupByDay ? g.day : gi}>
          {groupByDay && <h3 className="mb-1 px-1 text-xs font-medium text-muted">{formatDayLabel(g.day)}</h3>}
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {g.items.map((t) => {
              const overdue = !t.paid && t.date < today;
              return (
                <li key={t.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => edit(t)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        edit(t);
                      }
                    }}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: t.type === "transfer" ? "var(--muted)" : t.categoryColor ?? "#94a3b8" }}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {t.description}
                        {t.installmentNumber && (
                          <span className="ml-1.5 text-xs font-normal text-muted">
                            {t.installmentNumber}/{t.installmentTotal}
                          </span>
                        )}
                        {t.recurrenceId && <span className="ml-1.5 text-xs font-normal text-muted" title="Conta fixa">↻</span>}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {!groupByDay && `${formatDayLabel(t.date).slice(0, 5)} · `}
                        {t.type === "transfer"
                          ? `${t.accountName} → ${t.toAccountName ?? "?"}`
                          : `${t.categoryName ?? "Sem categoria"} · ${t.accountName}`}
                        {t.centerName && ` · ${t.centerName}`}
                        {!t.paid && (
                          <span className={overdue ? "font-medium text-expense" : "text-warning"}>
                            {" · "}
                            {overdue ? "atrasado" : "pendente"}
                          </span>
                        )}
                      </p>
                    </div>
                    {t.splitCount > 0 && (
                      <button
                        type="button"
                        className={`chip shrink-0 cursor-pointer ${t.splitOpen ? "text-warning" : "text-income"}`}
                        title="Gasto dividido com outras pessoas"
                        onClick={(e) => {
                          e.stopPropagation();
                          openSplit({ id: t.id, description: t.description, amount: t.amount });
                        }}
                      >
                        ÷ {t.splitCount - t.splitOpen}/{t.splitCount} {t.splitCount - t.splitOpen === 1 ? "pagou" : "pagaram"}
                      </button>
                    )}
                    {!t.paid && <PayButton id={t.id} label={t.type === "income" ? "Receber" : "Pagar"} />}
                    <span
                      className={`shrink-0 text-sm font-semibold tabular-nums ${
                        t.type === "income" ? "text-income" : t.type === "expense" ? "" : "text-muted"
                      } ${t.paid ? "" : "opacity-70"}`}
                    >
                      {t.type === "income" ? "+ " : t.type === "expense" ? "− " : ""}
                      {formatMoney(t.amount)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );

  function edit(t: TxRow) {
    openTransaction({
      id: t.id,
      type: t.type,
      amount: t.amount,
      description: t.description,
      date: t.date,
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      categoryId: t.categoryId,
      centerId: t.centerId,
      paid: t.paid,
      notes: t.notes,
      paymentInfo: t.paymentInfo,
      invoiceMonth: t.type === "transfer" ? t.invoiceMonth : null,
      installment: Boolean(t.installmentGroup),
    });
  }
}
