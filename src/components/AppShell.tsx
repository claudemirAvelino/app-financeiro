"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useAppData } from "./AppData";

const NAV = [
  { href: "/", label: "Início", icon: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" },
  { href: "/lancamentos", label: "Lançamentos", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/contas-do-mes", label: "Contas do mês", icon: "M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11" },
  { href: "/contas", label: "Contas e cartões", icon: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" },
  { href: "/patrimonio", label: "Patrimônio", icon: "M3 20h18M5 20V10l7-5 7 5v10M10 20v-5h4v5" },
  { href: "/planejamento", label: "Planejamento", icon: "M4 19V5M4 19h16M8 15l3-4 3 2 5-7" },
  { href: "/centros", label: "Centros e projetos", icon: "M4 5h7v6H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 13h7v6H4z" },
  { href: "/dividir", label: "Gastos divididos", icon: "M12 5v0M5 12h14M12 19v0M17 7l2-2M5 19l2-2" },
  { href: "/orcamento", label: "Orçamento", icon: "M12 3v9l6.5 6.5M21 12a9 9 0 1 1-9-9" },
  { href: "/metas", label: "Metas e provisões", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" },
  { href: "/importar", label: "Importar extrato", icon: "M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" },
  { href: "/ajustes", label: "Ajustes", icon: "M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M6 10v4M16 16v4" },
];

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/contas") return pathname === "/contas" || pathname.startsWith("/contas/");
  return pathname.startsWith(href);
}

export function AppShell({
  householdName,
  userName,
  children,
}: {
  householdName: string;
  userName: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { openTransaction } = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const mobileMain = [NAV[0], NAV[1], NAV[2]];

  return (
    <div className="mx-auto flex min-h-dvh max-w-7xl">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 border-r border-border p-4 lg:flex">
        <div className="mb-4 px-2">
          <p className="text-lg font-semibold text-primary">Meu Financeiro</p>
          <p className="truncate text-xs text-muted">{householdName}</p>
        </div>
        <button type="button" className="btn btn-primary mb-3" onClick={() => openTransaction()}>
          + Novo lançamento
        </button>
        <nav className="flex flex-col gap-0.5">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isActive(pathname, n.href) ? "page" : undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${
                isActive(pathname, n.href) ? "bg-primary-soft font-medium text-primary" : "text-muted hover:bg-surface-2"
              }`}
            >
              <Icon d={n.icon} />
              {n.label}
            </Link>
          ))}
        </nav>
        <p className="mt-auto truncate px-2 text-xs text-muted">Olá, {userName.split(" ")[0]}</p>
      </aside>

      <main className="min-w-0 flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-10">{children}</main>

      {menuOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)}>
          <nav
            className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-border bg-surface p-3 pb-24"
            onClick={(e) => e.stopPropagation()}
          >
            {NAV.slice(3).map((n) => (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setMenuOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm ${
                  isActive(pathname, n.href) ? "bg-primary-soft font-medium text-primary" : ""
                }`}
              >
                <Icon d={n.icon} />
                {n.label}
              </Link>
            ))}
          </nav>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-end border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {mobileMain.slice(0, 2).map((n) => (
          <MobileLink key={n.href} {...n} active={isActive(pathname, n.href)} onClick={() => setMenuOpen(false)} />
        ))}
        <div className="flex justify-center">
          <button
            type="button"
            aria-label="Novo lançamento"
            onClick={() => openTransaction()}
            className="-mt-5 mb-2 flex size-14 cursor-pointer items-center justify-center rounded-full bg-primary text-3xl leading-none text-primary-fg shadow-lg"
          >
            +
          </button>
        </div>
        <MobileLink {...mobileMain[2]} label="Contas" active={isActive(pathname, mobileMain[2].href)} onClick={() => setMenuOpen(false)} />
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          className={`flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 text-[11px] ${
            menuOpen || NAV.slice(3).some((n) => isActive(pathname, n.href)) ? "text-primary" : "text-muted"
          }`}
        >
          <Icon d="M4 6h16M4 12h16M4 18h16" />
          Mais
        </button>
      </nav>
    </div>
  );
}

function MobileLink({
  href,
  label,
  icon,
  active,
  onClick,
}: {
  href: string;
  label: string;
  icon: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${active ? "text-primary" : "text-muted"}`}
    >
      <Icon d={icon} />
      {label}
    </Link>
  );
}
