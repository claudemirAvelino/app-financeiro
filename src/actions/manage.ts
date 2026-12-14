"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { randomBytes } from "node:crypto";
import { accounts, apiKeys, budgets, categories, goals, households, rules, transactions, type AccountType } from "@/db/schema";
import { hashApiKey } from "@/lib/apiAuth";
import { requireUser } from "@/lib/auth";
import { isUUID, ownedCategory } from "@/lib/guards";
import { parseMoney } from "@/lib/money";
import { restoreBackup } from "@/lib/backup";
import { snapshotBalances } from "@/lib/wealth";
import { isISODate, todayISO } from "@/lib/dates";
import type { FormState } from "./auth";

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

function day(v: string): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}

// ---------- Contas e cartões ----------

export async function saveAccount(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = str(fd, "id");
  const name = str(fd, "name").slice(0, 60);
  if (!name) return { error: "Informe o nome." };
  const type = str(fd, "type") as AccountType;
  if (!["checking", "savings", "cash", "credit_card", "investment", "asset", "loan", "benefit"].includes(type)) return { error: "Tipo inválido." };
  const isWealth = type === "investment" || type === "asset" || type === "loan";
  const isCard = type === "credit_card";

  let values;
  if (isCard) {
    const closingDay = day(str(fd, "closingDay"));
    const dueDay = day(str(fd, "dueDay"));
    if (!closingDay || !dueDay) return { error: "Informe os dias de fechamento e vencimento (1 a 31)." };
    const limit = str(fd, "creditLimit") ? parseMoney(str(fd, "creditLimit")) : null;
    if (limit !== null && limit < 0) return { error: "Limite inválido." };
    values = { name, type, initialBalance: 0, closingDay, dueDay, creditLimit: limit };
  } else if (isWealth) {
    // Investimento, bem e dívida: informa-se o valor de hoje; o saldo inicial é ajustado para chegar nele.
    const value = str(fd, "currentValue") ? parseMoney(str(fd, "currentValue")) : 0;
    if (value === null || value < 0) return { error: "Valor inválido." };
    let net = 0;
    if (id && isUUID(id)) {
      const [row] = await db
        .select({
          net: sql<string>`coalesce(sum(case
            when ${transactions.accountId} = ${id} and ${transactions.toAccountId} = ${id} then 0
            when ${transactions.accountId} = ${id} and ${transactions.type} = 'income' then ${transactions.amount}
            when ${transactions.accountId} = ${id} then -${transactions.amount}
            else ${transactions.amount} end), 0)`,
        })
        .from(transactions)
        .where(and(eq(transactions.householdId, user.householdId), eq(transactions.paid, true), sql`(${transactions.accountId} = ${id} or ${transactions.toAccountId} = ${id})`));
      net = Number(row.net);
    }
    const purchase = str(fd, "purchaseValue") ? parseMoney(str(fd, "purchaseValue")) : null;
    if (str(fd, "purchaseValue") && (purchase === null || purchase < 0)) return { error: "Valor de compra inválido." };
    const purchasedOn = str(fd, "purchasedOn") || null;
    const warrantyUntil = str(fd, "warrantyUntil") || null;
    if ((purchasedOn && !isISODate(purchasedOn)) || (warrantyUntil && !isISODate(warrantyUntil))) return { error: "Data inválida." };
    values = {
      name, type, initialBalance: (type === "loan" ? -value : value) - net, closingDay: null, dueDay: null, creditLimit: null,
      purchaseValue: type === "asset" ? purchase : null, purchasedOn: type === "asset" ? purchasedOn : null,
      warrantyUntil: type === "asset" ? warrantyUntil : null, notes: str(fd, "notes").slice(0, 2000) || null,
      // Data da estimativa: hoje, sempre que o valor é informado à mão.
      valuedOn: todayISO(),
    };
  } else {
    const initial = str(fd, "initialBalance") ? parseMoney(str(fd, "initialBalance")) : 0;
    if (initial === null) return { error: "Saldo inicial inválido." };
    values = { name, type, initialBalance: initial, closingDay: null, dueDay: null, creditLimit: null };
  }

  if (id) {
    if (!isUUID(id)) return { error: "Conta inválida." };
    const [existing] = await db
      .select({ type: accounts.type })
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.householdId, user.householdId)));
    if (!existing) return { error: "Conta não encontrada." };
    if ((existing.type === "credit_card") !== isCard) {
      return { error: "Não dá para converter entre conta e cartão. Crie uma nova." };
    }
    await db.update(accounts).set(values).where(eq(accounts.id, id));
  } else {
    await db.insert(accounts).values({ ...values, householdId: user.householdId });
  }
  if (isWealth) await snapshotBalances(user.householdId);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setAccountArchived(id: string, archived: boolean): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db
    .update(accounts)
    .set({ archived })
    .where(and(eq(accounts.id, id), eq(accounts.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

/** Apaga a conta e todos os lançamentos dela. */
export async function deleteAccount(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

// ---------- Categorias e regras ----------

export async function saveCategory(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = str(fd, "id");
  const name = str(fd, "name").slice(0, 40);
  if (!name) return { error: "Informe o nome da categoria." };
  const color = /^#[0-9a-f]{6}$/i.test(str(fd, "color")) ? str(fd, "color") : "#64748b";
  if (id) {
    if (!isUUID(id)) return { error: "Categoria inválida." };
    await db
      .update(categories)
      .set({ name, color })
      .where(and(eq(categories.id, id), eq(categories.householdId, user.householdId)));
  } else {
    const kind = str(fd, "kind");
    if (kind !== "income" && kind !== "expense") return { error: "Tipo inválido." };
    await db.insert(categories).values({ householdId: user.householdId, name, kind, color });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Os lançamentos da categoria ficam "sem categoria". */
export async function deleteCategory(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(categories).where(and(eq(categories.id, id), eq(categories.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

export async function addRule(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const pattern = str(fd, "pattern").slice(0, 80);
  if (pattern.length < 2) return { error: "Informe um trecho da descrição (mínimo 2 letras)." };
  const cid = str(fd, "categoryId");
  const cat = isUUID(cid) ? await ownedCategory(user.householdId, cid) : null;
  if (!cat) return { error: "Escolha a categoria." };
  await db.insert(rules).values({ householdId: user.householdId, pattern, categoryId: cat.id });
  revalidatePath("/ajustes");
  return { ok: true };
}

export async function deleteRule(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(rules).where(and(eq(rules.id, id), eq(rules.householdId, user.householdId)));
  revalidatePath("/ajustes");
}

// ---------- Orçamento ----------

/** Campos `limit_<categoryId>`; vazio ou zero remove o limite. */
export async function saveBudgets(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const hid = user.householdId;
  const cats = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.householdId, hid), eq(categories.kind, "expense")));
  for (const c of cats) {
    const raw = fd.get(`limit_${c.id}`);
    if (raw === null) continue;
    const amount = String(raw).trim() ? parseMoney(String(raw)) : 0;
    if (amount === null || amount < 0) return { error: "Há um valor de limite inválido." };
    if (amount === 0) {
      await db.delete(budgets).where(and(eq(budgets.householdId, hid), eq(budgets.categoryId, c.id)));
    } else {
      await db
        .insert(budgets)
        .values({ householdId: hid, categoryId: c.id, amount })
        .onConflictDoUpdate({ target: [budgets.householdId, budgets.categoryId], set: { amount } });
    }
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------- Metas ----------

export async function saveGoal(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = str(fd, "id");
  const name = str(fd, "name").slice(0, 80);
  if (!name) return { error: "Dê um nome para a meta." };
  const target = parseMoney(str(fd, "targetAmount"));
  if (!target || target <= 0) return { error: "Informe o valor da meta." };
  const saved = str(fd, "savedAmount") ? parseMoney(str(fd, "savedAmount")) : 0;
  if (saved === null || saved < 0) return { error: "Valor guardado inválido." };
  const deadline = str(fd, "deadline");
  if (deadline && !isISODate(deadline)) return { error: "Prazo inválido." };
  const kind = str(fd, "kind") === "provision" ? ("provision" as const) : ("goal" as const);
  if (kind === "provision" && !deadline) return { error: "Informe a data em que a despesa vence." };
  const values = { name, targetAmount: target, savedAmount: saved, deadline: deadline || null, kind, heldInCash: fd.get("heldInCash") === "on" };
  if (id) {
    if (!isUUID(id)) return { error: "Meta inválida." };
    await db.update(goals).set(values).where(and(eq(goals.id, id), eq(goals.householdId, user.householdId)));
  } else {
    await db.insert(goals).values({ ...values, householdId: user.householdId });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Soma (ou retira, se negativo) um valor do que já foi guardado. */
export async function contributeGoal(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = str(fd, "id");
  if (!isUUID(id)) return { error: "Meta inválida." };
  const delta = parseMoney(str(fd, "amount"));
  if (!delta) return { error: "Informe um valor." };
  const signed = str(fd, "direction") === "out" ? -Math.abs(delta) : Math.abs(delta);
  await db
    .update(goals)
    .set({ savedAmount: sql`greatest(0, ${goals.savedAmount} + ${signed})` })
    .where(and(eq(goals.id, id), eq(goals.householdId, user.householdId)));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteGoal(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(goals).where(and(eq(goals.id, id), eq(goals.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

// ---------- Família ----------

export async function renameHousehold(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const name = str(fd, "name").slice(0, 60);
  if (!name) return { error: "Informe um nome." };
  await db.update(households).set({ name }).where(eq(households.id, user.householdId));
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------- Chaves de acesso (API) ----------

/** Cria uma chave; o valor só é devolvido aqui, uma única vez. */
export async function createApiKey(name: string, opts: { write?: boolean; days?: number | null } = {}): Promise<{ error: string } | { key: string }> {
  const user = await requireUser();
  const label = name.trim().slice(0, 60);
  if (!label) return { error: "Dê um nome para a chave." };
  const days = opts.days ?? null;
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return { error: "Validade inválida." };
  const key = `fin_${randomBytes(32).toString("base64url")}`;
  await db.insert(apiKeys).values({
    householdId: user.householdId, userId: user.id, name: label, keyHash: hashApiKey(key),
    scopes: opts.write === false ? "read" : "read,write",
    expiresAt: days ? new Date(Date.now() + days * 86400_000) : null,
  });
  revalidatePath("/ajustes");
  return { key };
}

export async function deleteApiKey(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.householdId, user.householdId)));
  revalidatePath("/ajustes");
}

// ---------- Cópia de segurança ----------

export async function restoreFromBackup(fd: FormData): Promise<{ error: string } | { accounts: number; transactions: number }> {
  const user = await requireUser();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Selecione o arquivo da cópia." };
  if (file.size > 4 * 1024 * 1024) return { error: "Arquivo grande demais (máximo 4 MB)." };
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return { error: "O arquivo não é um JSON válido." };
  }
  const result = await restoreBackup(user.householdId, user.id, data);
  if ("error" in result) return result;
  revalidatePath("/", "layout");
  return { accounts: result.restored.accounts, transactions: result.restored.transactions };
}
