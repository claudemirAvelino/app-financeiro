// Conversões puras entre os dados do Pluggy e o modelo do app (sem acesso a banco, para testar fácil).
import type { AccountType } from "@/db/schema";
import { TIMEZONE, addMonthsToMonth } from "@/lib/dates";
import { invoiceMonthFor } from "@/lib/cards";
import { normalizeDescription } from "@/lib/import";
import type { PluggyAccount, PluggyTransaction } from "./client";

export const toCents = (n: number) => Math.round(Math.abs(n) * 100);

/**
 * Data do lançamento no fuso de São Paulo. Alguns bancos mandam só a data (meia-noite UTC):
 * nesse caso vale o dia como veio, sem voltar para a véspera.
 */
export function txDate(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?(Z|\+00:00))?$/.test(iso)) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date(iso));
}

const dayOf = (iso: string | null | undefined) => (iso ? Number(txDate(iso).slice(8, 10)) : null);

export function mapAccount(a: PluggyAccount, connectorName: string) {
  const type: AccountType = a.type === "CREDIT" ? "credit_card" : a.subtype === "SAVINGS_ACCOUNT" ? "savings" : "checking";
  const label = (a.marketingName || a.name || "").trim();
  const name = (label && !normalizeDescription(label).includes(normalizeDescription(connectorName))
    ? `${connectorName} · ${label}`
    : label || connectorName
  ).slice(0, 60);
  return {
    name,
    type,
    closingDay: type === "credit_card" ? (dayOf(a.creditData?.balanceCloseDate) ?? 1) : null,
    dueDay: type === "credit_card" ? (dayOf(a.creditData?.balanceDueDate) ?? 10) : null,
    creditLimit: type === "credit_card" && a.creditData?.creditLimit ? toCents(a.creditData.creditLimit) : null,
  };
}

export type MappedTx = {
  importHash: string;
  type: "income" | "expense";
  amount: number;
  date: string;
  description: string;
  invoiceMonth: string | null;
  /** Pagamento de fatura visto pelo lado do cartão. */
  cardPayment: boolean;
};

export const PAYMENT_HASH_PREFIX = "pluggy:pay:";

/** Converte um lançamento do Pluggy; devolve null para os que não entram (pendentes, valor zero). */
export function mapTransaction(
  t: PluggyTransaction,
  account: { type: AccountType; closingDay: number | null; dueDay: number | null },
): MappedTx | null {
  if (t.status === "PENDING") return null;
  const raw = t.currencyCode !== "BRL" && t.amountInAccountCurrency != null ? t.amountInAccountCurrency : t.amount;
  const amount = toCents(raw);
  if (!amount) return null;
  const type = t.type === "CREDIT" ? "income" : "expense";
  const date = txDate(t.date);
  let description = (t.description || "").replace(/\s+/g, " ").trim() || "Sem descrição";
  const n = t.creditCardMetadata?.installmentNumber;
  const total = t.creditCardMetadata?.totalInstallments;
  if (n && total && total > 1 && !/\d+\s*\/\s*\d+/.test(description)) description += ` (${n}/${total})`;
  description = description.slice(0, 200);

  const isCard = account.type === "credit_card";
  let invoiceMonth: string | null = null;
  let cardPayment = false;
  if (isCard) {
    const open = invoiceMonthFor(date, account.closingDay ?? 1, account.dueDay ?? 10);
    cardPayment = type === "income" && /\b(pagamento|pagto|pgto)\b/.test(normalizeDescription(description));
    // O pagamento quita a última fatura já fechada, não a que está aberta no dia.
    invoiceMonth = cardPayment ? addMonthsToMonth(open, -1) : open;
  }
  return {
    importHash: `${cardPayment ? PAYMENT_HASH_PREFIX : "pluggy:"}${t.id}`,
    type,
    amount,
    date,
    description,
    invoiceMonth,
    cardPayment,
  };
}
