import { addDays } from "./dates";

export type Commitment = { date: string; amount: number; label: string; kind: "bill" | "invoice" };

export type FreeBalanceInput = {
  today: string;
  /** Saldo das contas do dia a dia (corrente, poupança, dinheiro). */
  cash: number;
  /** Contas a pagar em aberto e faturas de cartão em aberto, com vencimento. */
  commitments: Commitment[];
  /** Receitas previstas ainda não recebidas. */
  expectedIncome: { date: string; amount: number; label: string }[];
  /** Reservas que estão dentro das contas do dia a dia (metas e provisões marcadas assim). */
  reserved: number;
  /** Último dia do mês atual. */
  monthEnd: string;
};

export type FreeBalance = {
  /** Até quando vale a conta: véspera do próximo recebimento ou fim do mês. */
  until: string;
  nextIncome: { date: string; amount: number; label: string } | null;
  due: Commitment[];
  dueTotal: number;
  overdue: number;
  reserved: number;
  /** Saldo − compromissos até `until` − reservas. Pode ser negativo (déficit). */
  free: number;
  days: number;
  /** Quanto dá para gastar por dia até `until` (0 quando há déficit). */
  perDay: number;
  /** Saldo previsto no último dia do mês: saldo + a receber − a pagar no mês. */
  endOfMonth: number;
};

function daysBetween(a: string, b: string): number {
  let n = 0;
  for (let d = a; d < b && n < 400; d = addDays(d, 1)) n++;
  return n;
}

/**
 * Saldo livre: o que sobra do saldo de hoje depois de pagar tudo o que vence até o próximo
 * recebimento e de separar as reservas. Cada compromisso entra uma única vez: compra no cartão
 * conta pela fatura, nunca pela compra e pela fatura.
 */
export function freeBalance(i: FreeBalanceInput): FreeBalance {
  const nextIncome = i.expectedIncome.filter((x) => x.date > i.today).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
  const until = nextIncome ? addDays(nextIncome.date, -1) : i.monthEnd < i.today ? i.today : i.monthEnd;
  const due = i.commitments.filter((c) => c.date <= until).sort((a, b) => a.date.localeCompare(b.date));
  const dueTotal = due.reduce((s, c) => s + c.amount, 0);
  const overdue = due.filter((c) => c.date < i.today).reduce((s, c) => s + c.amount, 0);
  const free = i.cash - dueTotal - i.reserved;
  const days = Math.max(1, daysBetween(i.today, until) + 1);
  const inMonth = <T extends { date: string }>(x: T) => x.date <= i.monthEnd;
  const endOfMonth =
    i.cash +
    i.expectedIncome.filter(inMonth).reduce((s, x) => s + x.amount, 0) -
    i.commitments.filter(inMonth).reduce((s, c) => s + c.amount, 0);
  return {
    until, nextIncome, due, dueTotal, overdue, reserved: i.reserved, free, days,
    perDay: free > 0 ? Math.floor(free / days) : 0, endOfMonth,
  };
}
