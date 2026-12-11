import { addMonthsToMonth, daysInMonth, monthOf } from "./dates";

/**
 * Fatura (identificada pelo mês de vencimento, "AAAA-MM") em que cai uma compra.
 * Compras feitas no dia do fechamento ou depois entram na fatura seguinte.
 * Se o vencimento é em dia menor ou igual ao fechamento, vence no mês seguinte ao fechamento.
 */
export function invoiceMonthFor(
  dateISO: string,
  closingDay: number,
  dueDay: number,
): string {
  const day = Number(dateISO.slice(8, 10));
  const month = monthOf(dateISO);
  const closingMonth = day < closingDay ? month : addMonthsToMonth(month, 1);
  return dueDay > closingDay ? closingMonth : addMonthsToMonth(closingMonth, 1);
}

/** Data de vencimento de uma fatura. */
export function invoiceDueDate(invoiceMonth: string, dueDay: number): string {
  const [y, m] = invoiceMonth.split("-").map(Number);
  const d = Math.min(dueDay, daysInMonth(y, m));
  return `${invoiceMonth}-${String(d).padStart(2, "0")}`;
}
