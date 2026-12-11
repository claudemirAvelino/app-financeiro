import Link from "next/link";
import { addMonthsToMonth, formatMonth } from "@/lib/dates";

/** Navegação ‹ mês › que preserva os outros parâmetros da URL. */
export function MonthNav({
  month,
  basePath,
  params = {},
  label,
}: {
  month: string;
  basePath: string;
  params?: Record<string, string | undefined>;
  label?: string;
}) {
  const href = (m: string) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    sp.set("m", m);
    return `${basePath}?${sp.toString()}`;
  };
  return (
    <div className="flex items-center gap-1">
      <Link href={href(addMonthsToMonth(month, -1))} className="btn btn-sm" aria-label="Mês anterior">‹</Link>
      <span className="min-w-36 text-center text-sm font-medium">{label ?? formatMonth(month)}</span>
      <Link href={href(addMonthsToMonth(month, 1))} className="btn btn-sm" aria-label="Próximo mês">›</Link>
    </div>
  );
}
