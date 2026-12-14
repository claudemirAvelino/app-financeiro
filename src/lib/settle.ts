import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { CASH_TYPES } from "@/lib/accountTypes";
import { accounts, recurrences, transactions } from "@/db/schema";
import { addDays, monthEnd, monthOf, monthStart, todayISO } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { WINDOW_DAYS, matchesPattern, pickSettlement, remainingInParts } from "@/lib/settleMatch";

/**
 * Baixa automática: quando o pagamento (ou recebimento) de uma conta prevista chega pelo banco,
 * o lançamento do banco assume o lugar da previsão — com o valor e a data reais — e a previsão sai,
 * para não contar duas vezes.
 */
export async function settleBills(householdId: string): Promise<number> {
  const today = todayISO();
  let settled = await settleInParts(householdId);
  const pending = await db
    .select()
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(recurrences, eq(recurrences.id, transactions.recurrenceId))
    .where(
      and(
        eq(transactions.householdId, householdId),
        // As que chegam em partes já foram tratadas acima.
        or(isNull(transactions.recurrenceId), isNull(recurrences.matchPattern)),
        eq(transactions.bill, true),
        eq(transactions.paid, false),
        ne(transactions.type, "transfer"),
        inArray(accounts.type, CASH_TYPES),
        gte(transactions.date, addDays(today, -45)),
        lte(transactions.date, addDays(today, WINDOW_DAYS)),
      ),
    )
    .orderBy(asc(transactions.date));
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

/**
 * Baixa em partes: conta fixa com texto de identificação (ex.: "JR SISTEMAS"). Todo lançamento do banco
 * do mesmo mês cuja descrição contém o texto vira parte da previsão, e a previsão fica só com o que falta.
 * Quando o recebido cobre o previsto, a previsão sai. Recalcula do zero a cada vez, então pode rodar sempre.
 */
export async function settleInParts(householdId: string): Promise<number> {
  const today = todayISO();
  const recs = await db
    .select()
    .from(recurrences)
    .where(and(eq(recurrences.householdId, householdId), eq(recurrences.active, true), isNotNull(recurrences.matchPattern)));
  let changed = 0;
  for (const r of recs) {
    const pending = await db
      .select({ id: transactions.id, date: transactions.date, amount: transactions.amount })
      .from(transactions)
      .where(
        and(
          eq(transactions.householdId, householdId),
          eq(transactions.recurrenceId, r.id),
          eq(transactions.paid, false),
          gte(transactions.date, addDays(today, -45)),
          lte(transactions.date, addDays(today, 45)),
        ),
      );
    for (const p of pending) {
      const month = monthOf(p.date);
      const rows = await db
        .select({
          id: transactions.id, amount: transactions.amount, description: transactions.description, recurrenceId: transactions.recurrenceId,
          categoryId: transactions.categoryId, notes: transactions.notes, accountType: accounts.type,
        })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(
          and(
            eq(transactions.householdId, householdId),
            eq(transactions.type, r.type),
            eq(transactions.paid, true),
            isNotNull(transactions.importHash),
            gte(transactions.date, monthStart(month)),
            lte(transactions.date, monthEnd(month)),
            or(eq(transactions.recurrenceId, r.id), and(isNull(transactions.recurrenceId), eq(transactions.bill, false))),
          ),
        );
      const linked = rows.filter((x) => x.recurrenceId === r.id);
      const fresh = rows.filter((x) => x.recurrenceId === null && matchesPattern(x.description, r.matchPattern));
      // Nada novo no extrato: a previsão fica como está (inclusive o valor informado à mão).
      if (fresh.length === 0) continue;
      const before = linked.reduce((s, x) => s + x.amount, 0);
      const received = before + fresh.reduce((s, x) => s + x.amount, 0);
      // Previsto do mês = o que ainda está na previsão + o que já tinha sido abatido.
      const planned = p.amount + before;
      // Conta a pagar (água, luz, pet shop): o pagamento achado quita a conta com o valor real.
      // Renda: chega em partes e a previsão fica com o que falta.
      const left = r.type === "expense" ? 0 : remainingInParts(planned, received);
      await db.transaction(async (tx) => {
        for (const x of fresh) {
          await tx
            .update(transactions)
            .set({
              recurrenceId: r.id, categoryId: x.categoryId ?? r.categoryId, notes: x.notes ?? `Parte de: ${r.description}`.slice(0, 1000),
              // Compra no cartão continua sendo compra (entra pela fatura); em conta vira conta paga do checklist.
              ...(CASH_TYPES.includes(x.accountType) ? { bill: true } : {}),
            })
            .where(eq(transactions.id, x.id));
        }
        if (left === 0) await tx.delete(transactions).where(eq(transactions.id, p.id));
        else
          await tx
            .update(transactions)
            .set({ amount: left, notes: `Previsto ${formatMoney(planned)}; recebido ${formatMoney(received)} até agora.` })
            .where(eq(transactions.id, p.id));
      });
      changed++;
    }
  }
  return changed;
}
