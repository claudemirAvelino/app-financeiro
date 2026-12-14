"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gte, or } from "drizzle-orm";
import { db } from "@/db";
import { categories, centers, recurrences, transactions, type TxType } from "@/db/schema";
import { closedMonthError } from "@/lib/closing";
import { requireUser } from "@/lib/auth";
import { isUUID, ownedAccount, ownedCategory } from "@/lib/guards";
import { parseMoney } from "@/lib/money";
import { addDays, isISODate, isMonth, todayISO } from "@/lib/dates";
import { invoiceMonthFor } from "@/lib/cards";
import { insertNewTransaction } from "@/lib/createTx";
import { settleInParts } from "@/lib/settle";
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

  let centerId: string | null = null;
  const center = str(fd, "centerId");
  if (center && type !== "transfer") {
    const [c] = isUUID(center) ? await db.select({ id: centers.id }).from(centers).where(and(eq(centers.id, center), eq(centers.householdId, hid))) : [];
    if (!c) return { error: "Centro de custo inválido." };
    centerId = c.id;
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
    const closed = await closedMonthError(hid, existing.date, date);
    if (closed) return { error: closed };
    // Parcela mantém a fatura original se a data não mudou.
    if (isCard && existing.installmentGroup && existing.date === date && existing.accountId === account.id) {
      invoiceMonth = existing.invoiceMonth;
    }
    await db
      .update(transactions)
      .set({
        type, amount, date, description, notes, paymentInfo, paid,
        accountId: account.id, toAccountId, categoryId, invoiceMonth, centerId,
        updatedAt: new Date(), updatedBy: user.id,
        bill: isCard || type === "transfer" ? false : existing.bill || !paid,
      })
      .where(eq(transactions.id, id));
  } else {
    const closed = await closedMonthError(hid, date);
    if (closed) return { error: closed };
    const error = await insertNewTransaction({
      householdId: hid, userId: user.id, account, type, amount, date, description, toAccountId, categoryId,
      invoiceMonth, paid, notes, paymentInfo, centerId,
      installments: Math.floor(Number(str(fd, "installments") || "1")) || 1,
      repeat: str(fd, "repeat"),
    });
    if (error) return { error };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setPaid(id: string, paid: boolean): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  const [row] = await db.select({ date: transactions.date }).from(transactions).where(and(eq(transactions.id, id), eq(transactions.householdId, user.householdId)));
  if (!row || (await closedMonthError(user.householdId, row.date))) return;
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
  if (await closedMonthError(user.householdId, tx.date)) return;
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
  const matchPattern = str(fd, "matchPattern").slice(0, 60) || null;
  const variable = fd.get("variable") === "on";
  if (matchPattern && matchPattern.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return { error: "O texto do extrato precisa ter pelo menos 3 letras." };
  let categoryId: string | null = null;
  const cid = str(fd, "categoryId");
  if (cid) {
    const cat = isUUID(cid) ? await ownedCategory(hid, cid) : null;
    if (!cat || cat.kind !== rec.type) return { error: "Categoria inválida." };
    categoryId = cat.id;
  }
  const today = todayISO();
  await db.transaction(async (tx) => {
    await tx.update(recurrences).set({ amount, description, paymentInfo, categoryId, matchPattern, variable }).where(eq(recurrences.id, id));
    await tx
      .update(transactions)
      .set({ ...(variable ? {} : { amount }), description, paymentInfo, categoryId })
      .where(
        and(
          eq(transactions.recurrenceId, id),
          or(eq(transactions.paid, false), gte(transactions.date, nextDay(today))),
        ),
      );
  });
  // Previsão em partes: abate na hora o que já chegou do banco no mês.
  if (matchPattern) await settleInParts(hid);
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

/** Valor deste mês de uma conta ainda não paga (água, luz: a conta chegou com outro valor). */
export async function setBillAmount(id: string, input: string): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!isUUID(id)) return { error: "Conta inválida." };
  const amount = parseMoney(input);
  if (!amount || amount <= 0) return { error: "Informe um valor maior que zero." };
  const [row] = await db
    .select({ date: transactions.date, paid: transactions.paid })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.householdId, user.householdId)));
  if (!row) return { error: "Conta não encontrada." };
  const closed = await closedMonthError(user.householdId, row.date);
  if (closed) return { error: closed };
  await db
    .update(transactions)
    .set({ amount, updatedAt: new Date(), updatedBy: user.id })
    .where(and(eq(transactions.id, id), eq(transactions.householdId, user.householdId)));
  revalidatePath("/", "layout");
  return {};
}

/** Tipos de gasto do registro rápido de vale e a categoria em que cada um cai. */
const BENEFIT_KINDS: Record<string, { label: string; category: string }> = {
  mercado: { label: "Mercado", category: "Mercado" },
  refeicao: { label: "Refeição fora", category: "Alimentação fora" },
  combustivel: { label: "Combustível", category: "Transporte" },
  outro: { label: "Gasto com vale", category: "" },
};

/** Registro rápido de um gasto pago com vale: sai do saldo do vale, não das contas. */
export async function spendBenefit(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const hid = user.householdId;
  const account = isUUID(str(fd, "accountId")) ? await ownedAccount(hid, str(fd, "accountId")) : null;
  if (!account || account.type !== "benefit" || account.archived) return { error: "Escolha o vale." };
  const amount = parseMoney(str(fd, "amount"));
  if (!amount || amount <= 0) return { error: "Informe um valor maior que zero." };
  if (amount > 1_000_000_000) return { error: "Valor alto demais." };
  const date = str(fd, "date") || todayISO();
  if (!isISODate(date) || date > todayISO()) return { error: "Data inválida." };
  const kind = BENEFIT_KINDS[str(fd, "kind")];
  if (!kind) return { error: "Escolha o tipo de gasto." };
  const closed = await closedMonthError(hid, date);
  if (closed) return { error: closed };

  let categoryId: string | null = null;
  if (kind.category) {
    const [cat] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.householdId, hid), eq(categories.kind, "expense"), eq(categories.name, kind.category)));
    categoryId = cat?.id ?? null;
  }
  const error = await insertNewTransaction({
    householdId: hid, userId: user.id, account, type: "expense", amount, date,
    description: str(fd, "description").slice(0, 200) || kind.label,
    toAccountId: null, categoryId, invoiceMonth: null, paid: true, notes: null, paymentInfo: null,
    installments: 1, repeat: "",
  });
  if (error) return { error };
  revalidatePath("/", "layout");
  return { ok: true };
}
