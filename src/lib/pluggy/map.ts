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
/** Lançamento de cartão ainda não faturado (fatura aberta e parcelas futuras). */
export const PENDING_HASH_PREFIX = "pluggy:pend:";

/** Converte um lançamento do Pluggy; devolve null para os que não entram (pendentes de conta, valor zero). */
export type BillRef = { id: string; month: string; dueDate: string };

/** Faturas do banco em forma enxuta: mês e data de vencimento de cada uma. */
export function billRefs(bills: { id: string; dueDate: string }[]): BillRef[] {
  return bills.map((b) => ({ id: b.id, dueDate: txDate(b.dueDate), month: txDate(b.dueDate).slice(0, 7) }));
}

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** A fatura que um pagamento quitou: a de vencimento mais próximo da data do pagamento (até 20 dias). */
export function billForPayment(date: string, bills: BillRef[]): string | null {
  let best: BillRef | null = null;
  for (const b of bills) if (!best || dayDiff(b.dueDate, date) < dayDiff(best.dueDate, date)) best = b;
  return best && dayDiff(best.dueDate, date) <= 20 ? best.month : null;
}

export function mapTransaction(
  t: PluggyTransaction,
  account: { type: AccountType; closingDay: number | null; dueDay: number | null },
  bills: BillRef[] = [],
): MappedTx | null {
  // Em conta corrente, pendente ainda pode não acontecer. No cartão, "pendente" é o que ainda não
  // entrou numa fatura fechada: a fatura aberta e as parcelas futuras, que precisam aparecer.
  const pending = t.status === "PENDING";
  if (pending && account.type !== "credit_card") return null;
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
    // Quando o banco diz em qual fatura o lançamento entrou, vale o banco; o cálculo pelo dia de
    // fechamento fica para o que ainda não foi faturado.
    const billed = bills.find((b) => b.id === t.creditCardMetadata?.billId)?.month;
    invoiceMonth = cardPayment ? (billForPayment(date, bills) ?? addMonthsToMonth(open, -1)) : (billed ?? open);
    if (pending && !cardPayment && bills.length) {
      // Pendente não pode estar numa fatura que o banco já fechou: vai no mínimo para a seguinte.
      const next = addMonthsToMonth(bills.map((b) => b.month).sort().at(-1)!, 1);
      if (invoiceMonth < next) invoiceMonth = next;
    }
  }
  return {
    importHash: `${cardPayment ? PAYMENT_HASH_PREFIX : pending ? PENDING_HASH_PREFIX : "pluggy:"}${t.id}`,
    type,
    amount,
    date,
    description,
    invoiceMonth,
    cardPayment,
  };
}
