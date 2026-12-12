"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/planejamento", label: "Projeção" },
  { href: "/planejamento/simulacoes", label: "Simulações" },
  { href: "/planejamento/alertas", label: "Alertas" },
  { href: "/planejamento/indicadores", label: "Indicadores" },
  { href: "/planejamento/fechamento", label: "Fechamento" },
];

export function PlanTabs() {
  const pathname = usePathname();
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-surface-2 p-1" aria-label="Seções do planejamento">
      {TABS.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`min-h-9 shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-surface shadow-sm" : "text-muted"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
