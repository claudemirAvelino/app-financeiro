import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { recurrences, transactions, type accounts, type Frequency, type TxType } from "@/db/schema";
import { addMonths, addMonthsToMonth } from "./dates";
import { splitInstallments } from "./money";
import { materializeRecurrences } from "./queries";

export type NewTx = {
  householdId: string;
  userId: string;
  account: typeof accounts.$inferSelect;
  type: TxType;
  amount: number;
  date: string;
  description: string;
  toAccountId: string | null;
  categoryId: string | null;
  /** Fatura já calculada (cartão) ou null. */
  invoiceMonth: string | null;
  paid: boolean;
  notes: string | null;
  paymentInfo: string | null;
  installments: number;
  repeat: string;
  importHash?: string | null;
  centerId?: string | null;
  importBatchId?: string | null;
};

type SimpleTransaction = Omit<NewTx, "installments" | "repeat">;

function transactionBase(t: SimpleTransaction) {
  return {
    householdId: t.householdId, accountId: t.account.id, toAccountId: t.toAccountId, categoryId: t.categoryId,
    type: t.type, description: t.description, notes: t.notes, paymentInfo: t.paymentInfo, createdBy: t.userId,
    centerId: t.centerId ?? null, importBatchId: t.importBatchId ?? null,
  };
}

export async function insertSimpleTransaction(t: SimpleTransaction, writer: Pick<typeof db, "insert"> = db) {
  const [created] = await writer.insert(transactions).values({
    ...transactionBase(t), amount: t.amount, date: t.date, paid: t.paid, invoiceMonth: t.invoiceMonth,
    bill: t.account.type !== "credit_card" && t.type !== "transfer" && !t.paid,
    importHash: t.importHash ?? null,
  }).returning({ id: transactions.id });
  return created.id;
}

/**
 * Grava um lançamento novo já validado: simples, parcelado ou conta fixa.
 * Retorna uma mensagem de erro ou null.
 */
export async function insertNewTransaction(t: NewTx): Promise<string | null> {
  const isCard = t.account.type === "credit_card";
  const base = transactionBase(t);
  if (t.type === "expense" && t.installments > 1) {
    if (t.installments > 72) return "Máximo de 72 parcelas.";
    const group = randomUUID();
    const parts = splitInstallments(t.amount, t.installments);
    await db.insert(transactions).values(
      parts.map((value, i) => ({
        ...base,
        amount: value,
        date: addMonths(t.date, i),
        paid: isCard ? true : i === 0 ? t.paid : false,
        bill: !isCard,
        invoiceMonth: t.invoiceMonth ? addMonthsToMonth(t.invoiceMonth, i) : null,
        installmentGroup: group,
        installmentNumber: i + 1,
        installmentTotal: t.installments,
        importHash: i === 0 ? t.importHash ?? null : null,
      })),
    );
  } else if (t.type !== "transfer" && ["weekly", "monthly", "quarterly", "semiannual", "yearly"].includes(t.repeat)) {
    await db.transaction(async (tx) => {
      const [rec] = await tx
        .insert(recurrences)
        .values({
          householdId: t.householdId, accountId: t.account.id, categoryId: t.categoryId,
          type: t.type as "income" | "expense", amount: t.amount, description: t.description,
          paymentInfo: t.paymentInfo, frequency: t.repeat as Frequency, startDate: t.date, generatedUntil: t.date,
        })
        .returning({ id: recurrences.id });
      await tx.insert(transactions).values({
        ...base, amount: t.amount, date: t.date, paid: t.paid, bill: !isCard,
        invoiceMonth: t.invoiceMonth, recurrenceId: rec.id, importHash: t.importHash ?? null,
      });
    });
    await materializeRecurrences(t.householdId);
  } else {
    await insertSimpleTransaction(t);
  }
  return null;
}
