"use client";

import { useState, useTransition } from "react";
import { closeMonth, reopenMonth } from "@/actions/plan";

export function ClosingButtons({ month, closed }: { month: string; closed: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {closed ? (
        <button
          type="button" className="btn" disabled={pending}
          onClick={() => { if (window.confirm("Reabrir o mês? Os lançamentos voltam a poder ser alterados e a reabertura fica registrada.")) start(() => reopenMonth(month)); }}
        >
          {pending ? "Reabrindo…" : "Reabrir mês"}
        </button>
      ) : (
        <button
          type="button" className="btn btn-primary" disabled={pending}
          onClick={() => start(async () => { setError((await closeMonth(month)).error ?? null); })}
        >
          {pending ? "Fechando…" : "Fechar mês"}
        </button>
      )}
      {error && <p role="alert" className="text-sm text-expense">{error}</p>}
    </div>
  );
}
