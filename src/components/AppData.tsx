"use client";

import { createContext, useCallback, useContext, useState } from "react";
import type { AccountType, CategoryKind } from "@/db/schema";
import { SplitDialog, type SplitTarget } from "./SplitDialog";
import { TransactionDialog, type TxInitial } from "./TransactionDialog";

export type AccountOption = {
  id: string;
  name: string;
  type: AccountType;
  archived: boolean;
};
export type CategoryOption = { id: string; name: string; kind: CategoryKind; color: string };
export type CenterOption = { id: string; name: string; kind: "center" | "project"; done: boolean };

type Ctx = {
  accounts: AccountOption[];
  categories: CategoryOption[];
  centers: CenterOption[];
  today: string;
  openTransaction: (initial?: TxInitial) => void;
  /** Abre a divisão de um gasto com outras pessoas. */
  openSplit: (target: SplitTarget) => void;
};

const AppDataContext = createContext<Ctx | null>(null);

export function useAppData(): Ctx {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("AppDataProvider ausente");
  return ctx;
}

export function AppDataProvider({
  accounts,
  categories,
  centers,
  today,
  children,
}: {
  accounts: AccountOption[];
  categories: CategoryOption[];
  centers: CenterOption[];
  today: string;
  children: React.ReactNode;
}) {
  const [dialog, setDialog] = useState<{ key: number; initial: TxInitial } | null>(null);
  const openTransaction = useCallback(
    (initial: TxInitial = {}) => setDialog((d) => ({ key: (d?.key ?? 0) + 1, initial })),
    [],
  );
  const [split, setSplit] = useState<SplitTarget | null>(null);
  const openSplit = useCallback((target: SplitTarget) => {
    setDialog(null);
    setSplit(target);
  }, []);
  return (
    <AppDataContext.Provider value={{ accounts, categories, centers, today, openTransaction, openSplit }}>
      {children}
      {split && <SplitDialog key={split.id} target={split} onClose={() => setSplit(null)} />}
      {dialog && (
        <TransactionDialog key={dialog.key} initial={dialog.initial} onClose={() => setDialog(null)} />
      )}
    </AppDataContext.Provider>
  );
}

/** Botão que abre o formulário de lançamento (novo ou pré-preenchido). */
export function NewTransactionButton({
  initial,
  className = "btn btn-primary",
  children,
}: {
  initial?: TxInitial;
  className?: string;
  children: React.ReactNode;
}) {
  const { openTransaction } = useAppData();
  return (
    <button type="button" className={className} onClick={() => openTransaction(initial)}>
      {children}
    </button>
  );
}
