"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { and, eq, gte, or } from "drizzle-orm";
import { db } from "@/db";
import { recurrences, transactions, type Frequency, type TxType } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { isUUID, ownedAccount, ownedCategory } from "@/lib/guards";
import { parseMoney, splitInstallments } from "@/lib/money";
import { addDays, addMonths, addMonthsToMonth, isISODate, isMonth, todayISO } from "@/lib/dates";
import { invoiceMonthFor } from "@/lib/cards";
import { materializeRecurrences } from "@/lib/queries";
import type { FormState } from "./auth";

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

export async function saveTransaction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const hid = user.householdId;

  const id = str(fd, "id");
  const rawType = str(fd, "type");
  if (rawType !== "income" && rawType !== "expense" && rawType !== "transfer") return { error: "Tipo inválido." };
  const type: TxType = rawType;
  const amount = parseMoney(str(fd, "amount"));
  if (!amount || amount <= 0) return { error: "Informe um valor maior que zero." };
  if (amount > 1_000_000_000) return { error: "Valor alto demais." };
  const date = str(fd, "date");
  if (!isISODate(date)) return { error: "Data inválida." };
  const description =
    str(fd, "description").slice(0, 200) || (type === "transfer" ? "Transferência" : "");
  if (!description) return { error: "Informe uma descrição." };

  const account = isUUID(str(fd, "accountId")) ? await ownedAccount(hid, str(fd, "accountId")) : null;
  if (!account) return { error: "Escolha a conta." };
  const isCard = account.type === "credit_card";

  let toAccountId: string | null = null;
  let categoryId: string | null = null;
  let invoiceMonth: string | null = null;
  if (type === "transfer") {
    const to = isUUID(str(fd, "toAccountId")) ? await ownedAccount(hid, str(fd, "toAccountId")) : null;
    if (!to) return { error: "Escolha a conta de destino." };
    if (to.id === account.id) return { error: "Origem e destino precisam ser contas diferentes." };
    toAccountId = to.id;
    if (to.type === "credit_card") {
      // Transferência para cartão = pagamento de fatura.
      const m = str(fd, "invoiceMonth");
      invoiceMonth = isMonth(m) ? m : invoiceMonthFor(date, to.closingDay ?? 1, to.dueDay ?? 10);
    }
  } else {
    const cid = str(fd, "categoryId");
    if (cid) {
      const cat = isUUID(cid) ? await ownedCategory(hid, cid) : null;
      if (!cat || cat.kind !== type) return { error: "Categoria inválida." };
      categoryId = cat.id;
    }
    if (isCard) invoiceMonth = invoiceMonthFor(date, account.closingDay ?? 1, account.dueDay ?? 10);
  }

  const paid = isCard ? true : fd.get("paid") === "on";
  const notes = str(fd, "notes").slice(0, 1000) || null;
  const paymentInfo = str(fd, "paymentInfo").slice(0, 500) || null;

  if (id) {
    if (!isUUID(id)) return { error: "Lançamento inválido." };
    const [existing] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.householdId, hid)));
    if (!existing) return { error: "Lançamento não encontrado." };
    // Parcela mantém a fatura original se a data não mudou.
    if (isCard && existing.installmentGroup && existing.date === date && existing.accountId === account.id) {
      invoiceMonth = existing.invoiceMonth;
    }
    await db
      .update(transactions)
      .set({
        type, amount, date, description, notes, paymentInfo, paid,
        accountId: account.id, toAccountId, categoryId, invoiceMonth,
        bill: isCard || type === "transfer" ? false : existing.bill || !paid,
      })
      .where(eq(transactions.id, id));
  } else {
    const installments = Math.floor(Number(str(fd, "installments") || "1"));
    const repeat = str(fd, "repeat");
    const base = {
      householdId: hid, accountId: account.id, toAccountId, categoryId, type,
      description, notes, paymentInfo, createdBy: user.id,
    };
    if (type === "expense" && installments > 1) {
      if (installments > 72) return { error: "Máximo de 72 parcelas." };
      const group = randomUUID();
      const parts = splitInstallments(amount, installments);
      await db.insert(transactions).values(
        parts.map((value, i) => ({
          ...base,
          amount: value,
          date: addMonths(date, i),
          paid: isCard ? true : i === 0 ? paid : false,
          bill: !isCard,
          invoiceMonth: invoiceMonth ? addMonthsToMonth(invoiceMonth, i) : null,
          installmentGroup: group,
          installmentNumber: i + 1,
          installmentTotal: installments,
        })),
      );
    } else if (type !== "transfer" && ["weekly", "monthly", "yearly"].includes(repeat)) {
      await db.transaction(async (tx) => {
        const [rec] = await tx
          .insert(recurrences)
          .values({
            householdId: hid, accountId: account.id, categoryId, type: type as "income" | "expense",
            amount, description, paymentInfo, frequency: repeat as Frequency, startDate: date, generatedUntil: date,
          })
          .returning({ id: recurrences.id });
        await tx.insert(transactions).values({
          ...base, amount, date, paid, bill: !isCard, invoiceMonth, recurrenceId: rec.id,
        });
      });
      await materializeRecurrences(hid);
    } else {
      await db.insert(transactions).values({
        ...base, amount, date, paid, invoiceMonth,
        bill: !isCard && type !== "transfer" && !paid,
      });
    }
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setPaid(id: string, paid: boolean): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db
    .update(transactions)
    .set({ paid })
    .where(and(eq(transactions.id, id), eq(transactions.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

/** scope "following": apaga esta parcela e as seguintes da mesma compra. */
export async function deleteTransaction(id: string, scope: "one" | "following" = "one"): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  const [tx] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.householdId, user.householdId)));
  if (!tx) return;
  if (scope === "following" && tx.installmentGroup && tx.installmentNumber) {
    await db
      .delete(transactions)
      .where(
        and(
          eq(transactions.householdId, user.householdId),
          eq(transactions.installmentGroup, tx.installmentGroup),
          gte(transactions.installmentNumber, tx.installmentNumber),
        ),
      );
  } else {
    await db.delete(transactions).where(eq(transactions.id, id));
  }
  revalidatePath("/", "layout");
}

/** Edita uma conta fixa e reflete nos lançamentos futuros ainda não pagos. */
export async function saveRecurrence(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const hid = user.householdId;
  const id = str(fd, "id");
  if (!isUUID(id)) return { error: "Conta fixa inválida." };
  const [rec] = await db
    .select()
    .from(recurrences)
    .where(and(eq(recurrences.id, id), eq(recurrences.householdId, hid)));
  if (!rec) return { error: "Conta fixa não encontrada." };
  const amount = parseMoney(str(fd, "amount"));
  if (!amount || amount <= 0) return { error: "Informe um valor maior que zero." };
  const description = str(fd, "description").slice(0, 200);
  if (!description) return { error: "Informe uma descrição." };
  const paymentInfo = str(fd, "paymentInfo").slice(0, 500) || null;
  let categoryId: string | null = null;
  const cid = str(fd, "categoryId");
  if (cid) {
    const cat = isUUID(cid) ? await ownedCategory(hid, cid) : null;
    if (!cat || cat.kind !== rec.type) return { error: "Categoria inválida." };
    categoryId = cat.id;
  }
  const today = todayISO();
  await db.transaction(async (tx) => {
    await tx.update(recurrences).set({ amount, description, paymentInfo, categoryId }).where(eq(recurrences.id, id));
    await tx
      .update(transactions)
      .set({ amount, description, paymentInfo, categoryId })
      .where(
        and(
          eq(transactions.recurrenceId, id),
          or(eq(transactions.paid, false), gte(transactions.date, nextDay(today))),
        ),
      );
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

function nextDay(iso: string): string {
  return addDays(iso, 1);
}

/** Encerra uma conta fixa: remove os lançamentos futuros ainda não pagos e para de gerar novos. */
export async function deleteRecurrence(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  const hid = user.householdId;
  const [rec] = await db
    .select({ id: recurrences.id })
    .from(recurrences)
    .where(and(eq(recurrences.id, id), eq(recurrences.householdId, hid)));
  if (!rec) return;
  const today = todayISO();
  await db.transaction(async (tx) => {
    await tx
      .delete(transactions)
      .where(
        and(
          eq(transactions.recurrenceId, id),
          or(eq(transactions.paid, false), gte(transactions.date, nextDay(today))),
        ),
      );
    await tx.delete(recurrences).where(eq(recurrences.id, id));
  });
  revalidatePath("/", "layout");
}
