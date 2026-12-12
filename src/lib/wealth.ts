import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { balanceSnapshots, transactions } from "@/db/schema";
import { netWorth, type NetWorth } from "./accountTypes";
import { addMonthsToMonth, monthEnd, monthOf, todayISO } from "./dates";
import { getAccounts } from "./queries";

/** Grava a fotografia de hoje do saldo de cada conta ativa (uma por conta por dia). */
export async function snapshotBalances(householdId: string): Promise<void> {
  const list = (await getAccounts(householdId)).filter((a) => !a.archived);
  if (!list.length) return;
  const today = todayISO();
  await db
    .insert(balanceSnapshots)
    .values(list.map((a) => ({ householdId, accountId: a.id, date: today, balance: a.balance })))
    .onConflictDoUpdate({ target: [balanceSnapshots.accountId, balanceSnapshots.date], set: { balance: sql`excluded.balance` } });
}

export type WealthMonth = NetWorth & { month: string; estimated: boolean };

/**
 * Patrimônio no fim de cada mês. Usa a fotografia do mês quando existe; antes disso, reconstrói o saldo
 * pelos lançamentos (saldo de hoje menos o que aconteceu depois) — por isso esses meses são estimativa:
 * bens e dívidas aparecem com o valor de hoje, sem os juros e a valorização do período.
 */
export async function wealthHistory(householdId: string, months = 12): Promise<WealthMonth[]> {
  const list = (await getAccounts(householdId)).filter((a) => !a.archived);
  const current = monthOf(todayISO());
  const first = addMonthsToMonth(current, -(months - 1));
  const [moves, snaps] = await Promise.all([
    db
      .select({
        month: sql<string>`to_char(${transactions.date}, 'YYYY-MM')`,
        accountId: transactions.accountId,
        toAccountId: transactions.toAccountId,
        type: transactions.type,
        total: sql<string>`sum(${transactions.amount})`,
      })
      .from(transactions)
      .where(and(eq(transactions.householdId, householdId), eq(transactions.paid, true), gte(transactions.date, monthEnd(first))))
      .groupBy(sql`1`, transactions.accountId, transactions.toAccountId, transactions.type),
    db
      .select({ accountId: balanceSnapshots.accountId, date: balanceSnapshots.date, balance: balanceSnapshots.balance })
      .from(balanceSnapshots)
      .where(and(eq(balanceSnapshots.householdId, householdId), gte(balanceSnapshots.date, `${first}-01`))),
  ]);
  // Variação líquida de cada conta em cada mês.
  const delta = new Map<string, number>();
  const add = (id: string, month: string, v: number) => delta.set(`${id}|${month}`, (delta.get(`${id}|${month}`) ?? 0) + v);
  for (const m of moves) {
    const v = Number(m.total);
    if (m.toAccountId === m.accountId) continue;
    add(m.accountId, m.month, m.type === "income" ? v : -v);
    if (m.toAccountId) add(m.toAccountId, m.month, v);
  }
  // Última fotografia de cada conta em cada mês.
  const snap = new Map<string, { date: string; balance: number }>();
  for (const s of snaps) {
    const k = `${s.accountId}|${monthOf(s.date)}`;
    const prev = snap.get(k);
    if (!prev || s.date > prev.date) snap.set(k, s);
  }
  const out: WealthMonth[] = [];
  const running = new Map(list.map((a) => [a.id, a.balance]));
  for (let i = 0; i < months; i++) {
    const month = addMonthsToMonth(current, -i);
    let estimated = false;
    const balances = list.map((a) => {
      if (i === 0) return { type: a.type, balance: a.balance };
      const s = snap.get(`${a.id}|${month}`);
      if (s) return { type: a.type, balance: s.balance };
      estimated = true;
      return { type: a.type, balance: running.get(a.id)! };
    });
    out.push({ month, estimated, ...netWorth(balances) });
    // Para chegar ao fim do mês anterior, desfaz o que aconteceu neste mês.
    for (const a of list) running.set(a.id, running.get(a.id)! - (delta.get(`${a.id}|${month}`) ?? 0));
  }
  return out.reverse();
}
