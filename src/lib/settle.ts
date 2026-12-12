import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { CASH_TYPES } from "@/lib/accountTypes";
import { accounts, transactions } from "@/db/schema";
import { addDays, todayISO } from "@/lib/dates";
import { WINDOW_DAYS, pickSettlement } from "@/lib/settleMatch";

/**
 * Baixa automática: quando o pagamento (ou recebimento) de uma conta prevista chega pelo banco,
 * o lançamento do banco assume o lugar da previsão — com o valor e a data reais — e a previsão sai,
 * para não contar duas vezes.
 */
export async function settleBills(householdId: string): Promise<number> {
  const today = todayISO();
  const pending = await db
    .select()
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.householdId, householdId),
        eq(transactions.bill, true),
        eq(transactions.paid, false),
        ne(transactions.type, "transfer"),
        inArray(accounts.type, CASH_TYPES),
        gte(transactions.date, addDays(today, -45)),
        lte(transactions.date, addDays(today, WINDOW_DAYS)),
      ),
    )
    .orderBy(asc(transactions.date));
  let settled = 0;
  for (const { transactions: p } of pending) {
    const candidates = await db
      .select({ id: transactions.id, amount: transactions.amount, date: transactions.date, categoryId: transactions.categoryId, description: transactions.description, notes: transactions.notes })
      .from(transactions)
      .where(
        and(
          eq(transactions.householdId, householdId),
          eq(transactions.accountId, p.accountId),
          eq(transactions.type, p.type),
          eq(transactions.paid, true),
          eq(transactions.bill, false),
          isNotNull(transactions.importHash),
          gte(transactions.date, addDays(p.date, -WINDOW_DAYS)),
          lte(transactions.date, addDays(p.date, WINDOW_DAYS)),
        ),
      );
    const real = pickSettlement(p, candidates);
    if (!real) continue;
    await db.transaction(async (tx) => {
      await tx
        .update(transactions)
        .set({
          bill: true,
          description: p.description,
          notes: real.notes ?? `No extrato: ${real.description}`.slice(0, 1000),
          categoryId: p.categoryId ?? real.categoryId,
          paymentInfo: p.paymentInfo,
          recurrenceId: p.recurrenceId,
          installmentGroup: p.installmentGroup,
          installmentNumber: p.installmentNumber,
          installmentTotal: p.installmentTotal,
        })
        .where(eq(transactions.id, real.id));
      await tx.delete(transactions).where(eq(transactions.id, p.id));
    });
    settled++;
  }
  return settled;
}
