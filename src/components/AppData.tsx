"use client";

import { createContext, useCallback, useContext, useState } from "react";
import type { AccountType, CategoryKind } from "@/db/schema";
import { TransactionDialog, type TxInitial } from "./TransactionDialog";

export type AccountOption = {
  id: string;
  name: string;
  type: AccountType;
  archived: boolean;
};
export type CategoryOption = { id: string; name: string; kind: CategoryKind; color: string };

type Ctx = {
  accounts: AccountOption[];
  categories: CategoryOption[];
  today: string;
  openTransaction: (initial?: TxInitial) => void;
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
  today,
  children,
}: {
  accounts: AccountOption[];
  categories: CategoryOption[];
  today: string;
  children: React.ReactNode;
}) {
  const [dialog, setDialog] = useState<{ key: number; initial: TxInitial } | null>(null);
  const openTransaction = useCallback(
    (initial: TxInitial = {}) => setDialog((d) => ({ key: (d?.key ?? 0) + 1, initial })),
    [],
  );
  return (
    <AppDataContext.Provider value={{ accounts, categories, today, openTransaction }}>
      {children}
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
