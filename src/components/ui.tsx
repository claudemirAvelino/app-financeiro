import { formatMoney } from "@/lib/money";

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="h1">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

export function Money({ cents, signed = false, className = "" }: { cents: number; signed?: boolean; className?: string }) {
  const tone = signed ? (cents < 0 ? "text-expense" : cents > 0 ? "text-income" : "") : "";
  return <span className={`tabular-nums ${tone} ${className}`}>{formatMoney(cents)}</span>;
}

export function Progress({ value, max, tone = "primary" }: { value: number; max: number; tone?: "primary" | "warning" | "expense" }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const color = tone === "expense" ? "bg-expense" : tone === "warning" ? "bg-warning" : "bg-primary";
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted">{children}</p>;
}
