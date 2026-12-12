"use server";

import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { importBatches, transactions } from "@/db/schema";
import { batchBodySchema, batchIssue, runBatch, type BatchOutput } from "@/lib/batch";
import { activeClosing, closedMonthError } from "@/lib/closing";
import { monthOf } from "@/lib/dates";
import { requireUser } from "@/lib/auth";
import { isUUID, ownedAccount } from "@/lib/guards";
import { normalizeDescription, parseBankFile } from "@/lib/import";
import { getCategories, getRules } from "@/lib/queries";
import { isISODate } from "@/lib/dates";
import { invoiceMonthFor } from "@/lib/cards";

export type PreviewRow = {
  hash: string;
  date: string;
  description: string;
  /** Centavos com sinal já ajustado: negativo = despesa, positivo = receita. */
  amount: number;
  categoryId: string | null;
  /** Já importado antes (mesmo arquivo/linha). */
  duplicate: boolean;
  /** Existe lançamento manual com mesma data e valor nesta conta. */
  similar: boolean;
};

export type PreviewResult = { error: string } | { rows: PreviewRow[]; skipped: number };

const MAX_ROWS = 3000;

export async function previewImport(fd: FormData): Promise<PreviewResult> {
  const user = await requireUser();
  const hid = user.householdId;
  const accountId = String(fd.get("accountId") ?? "");
  const account = isUUID(accountId) ? await ownedAccount(hid, accountId) : null;
  if (!account) return { error: "Escolha a conta do extrato." };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Selecione um arquivo OFX ou CSV." };
  if (file.size > 4 * 1024 * 1024) return { error: "Arquivo grande demais (máximo 4 MB)." };

  let parsed;
  try {
    parsed = parseBankFile(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Não consegui ler o arquivo." };
  }
  if (parsed.rows.length === 0) return { error: "Não encontrei lançamentos neste arquivo." };
  if (parsed.rows.length > MAX_ROWS) return { error: `O arquivo tem mais de ${MAX_ROWS} lançamentos; divida em períodos menores.` };
  const invert = fd.get("invert") === "on";

  // Hash estável por linha do arquivo, para reimportar sem duplicar.
  const seen = new Map<string, number>();
  const hashed = parsed.rows.map((r) => {
    let key: string;
    if (r.externalId) key = `${account.id}|id|${r.externalId}`;
    else {
      const k = `${account.id}|${r.date}|${r.amount}|${normalizeDescription(r.description)}`;
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      key = `${k}|${n}`;
    }
    return { ...r, hash: createHash("sha1").update(key).digest("hex") };
  });

  const dates = hashed.map((r) => r.date).sort();
  const [already, sameAccount, history, rules, categories] = await Promise.all([
    db
      .select({ h: transactions.importHash })
      .from(transactions)
      .where(and(eq(transactions.householdId, hid), inArray(transactions.importHash, hashed.map((r) => r.hash)))),
    db
      .select({ date: transactions.date, amount: transactions.amount, type: transactions.type })
      .from(transactions)
      .where(
        and(
          eq(transactions.householdId, hid),
          eq(transactions.accountId, account.id),
          gte(transactions.date, dates[0]),
          lte(transactions.date, dates[dates.length - 1]),
        ),
      ),
    db
      .select({ description: transactions.description, categoryId: transactions.categoryId, type: transactions.type })
      .from(transactions)
      .where(and(eq(transactions.householdId, hid), isNotNull(transactions.categoryId)))
      .orderBy(desc(transactions.createdAt))
      .limit(3000),
    getRules(hid),
    getCategories(hid),
  ]);
  const importedSet = new Set(already.map((a) => a.h));
  const existingSet = new Set(sameAccount.map((t) => `${t.date}|${t.type}|${t.amount}`));
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const byDescription = new Map<string, string>();
  for (const h of history) {
    const k = `${h.type}|${normalizeDescription(h.description)}`;
    if (!byDescription.has(k)) byDescription.set(k, h.categoryId!);
  }
  const normRules = rules.map((r) => ({ pattern: normalizeDescription(r.pattern), categoryId: r.categoryId }));

  const rows: PreviewRow[] = hashed.map((r) => {
    const amount = invert ? -r.amount : r.amount;
    const type = amount < 0 ? "expense" : "income";
    const nd = normalizeDescription(r.description);
    const rule = normRules.find((x) => nd.includes(x.pattern) && kindOf.get(x.categoryId) === type);
    const duplicate = importedSet.has(r.hash);
    return {
      hash: r.hash,
      date: r.date,
      description: r.description,
      amount,
      categoryId: rule?.categoryId ?? byDescription.get(`${type}|${nd}`) ?? null,
      duplicate,
      similar: !duplicate && existingSet.has(`${r.date}|${type}|${Math.abs(amount)}`),
    };
  });
  return { rows, skipped: parsed.skipped };
}

export type ConfirmRow = { hash: string; date: string; description: string; amount: number; categoryId: string | null };

export async function confirmImport(
  accountId: string,
  rows: ConfirmRow[],
  fileName = "",
): Promise<{ error: string } | { imported: number; ignored: number }> {
  const user = await requireUser();
  const hid = user.householdId;
  const account = isUUID(accountId) ? await ownedAccount(hid, accountId) : null;
  if (!account) return { error: "Conta inválida." };
  if (!Array.isArray(rows) || rows.length === 0) return { error: "Nenhum lançamento selecionado." };
  if (rows.length > MAX_ROWS) return { error: "Lançamentos demais de uma vez." };
  const kindOf = new Map((await getCategories(hid)).map((c) => [c.id, c.kind]));
  const isCard = account.type === "credit_card";

  const values: (typeof transactions.$inferInsert)[] = [];
  for (const r of rows) {
    if (
      typeof r?.hash !== "string" || !/^[0-9a-f]{40}$/.test(r.hash) ||
      typeof r.date !== "string" || !isISODate(r.date) ||
      !Number.isInteger(r.amount) || r.amount === 0 || Math.abs(r.amount) > 1_000_000_000 ||
      typeof r.description !== "string"
    ) {
      return { error: "Dados de importação inválidos." };
    }
    const type = r.amount < 0 ? ("expense" as const) : ("income" as const);
    values.push({
      householdId: hid,
      accountId: account.id,
      type,
      amount: Math.abs(r.amount),
      date: r.date,
      description: r.description.trim().slice(0, 200) || "Sem descrição",
      categoryId: r.categoryId && kindOf.get(r.categoryId) === type ? r.categoryId : null,
      paid: true,
      invoiceMonth: isCard ? invoiceMonthFor(r.date, account.closingDay ?? 1, account.dueDay ?? 10) : null,
      importHash: r.hash,
      createdBy: user.id,
    });
  }
  const closed = await closedMonthError(hid, ...new Set(values.map((v) => v.date)));
  if (closed) return { error: closed };
  const imported = await db.transaction(async (tx) => {
    const [batch] = await tx
      .insert(importBatches)
      .values({ householdId: hid, userId: user.id, source: "file", label: `${account.name}${fileName ? ` · ${fileName.slice(0, 80)}` : ""}`, count: 0 })
      .returning({ id: importBatches.id });
    const inserted = await tx
      .insert(transactions)
      .values(values.map((v) => ({ ...v, importBatchId: batch.id })))
      .onConflictDoNothing({ target: [transactions.householdId, transactions.importHash] })
      .returning({ id: transactions.id });
    // Importação que não trouxe nada novo não entra no histórico.
    if (inserted.length === 0) await tx.delete(importBatches).where(eq(importBatches.id, batch.id));
    else await tx.update(importBatches).set({ count: inserted.length }).where(eq(importBatches.id, batch.id));
    return inserted.length;
  });
  revalidatePath("/", "layout");
  return { imported, ignored: values.length - imported };
}

export type JsonImportResult = { error: string } | { dryRun: boolean; result: BatchOutput };

/**
 * JSON colado na tela (em geral produzido por um assistente), validado pelo mesmo esquema da API
 * em lote. Com `dryRun` só confere e mostra o que aconteceria.
 */
export async function importJson(text: string, dryRun: boolean): Promise<JsonImportResult> {
  const user = await requireUser();
  if (typeof text !== "string" || !text.trim()) return { error: "Cole o JSON." };
  if (text.length > 1_000_000) return { error: "JSON grande demais (máximo 1 MB)." };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "O texto não é um JSON válido." };
  }
  // Aceita também uma lista solta de lançamentos.
  const body = batchBodySchema.safeParse(Array.isArray(json) ? { transactions: json } : json);
  if (!body.success) return { error: batchIssue(body.error) };
  const total = body.data.accounts.length + body.data.categories.length + body.data.rules.length + body.data.transactions.length;
  if (total === 0) return { error: "O JSON não tem contas, categorias, regras nem lançamentos (use as chaves accounts, categories, rules, transactions)." };
  if (dryRun) return { dryRun: true, result: await runBatch(user.householdId, user.id, body.data, { dryRun: true }) };
  const [batch] = await db
    .insert(importBatches)
    .values({ householdId: user.householdId, userId: user.id, source: "json", label: "JSON colado", count: 0 })
    .returning({ id: importBatches.id });
  const result = await runBatch(user.householdId, user.id, body.data, { importBatchId: batch.id });
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(and(eq(transactions.householdId, user.householdId), eq(transactions.importBatchId, batch.id)));
  if (n === 0) await db.delete(importBatches).where(eq(importBatches.id, batch.id));
  else await db.update(importBatches).set({ count: n }).where(eq(importBatches.id, batch.id));
  revalidatePath("/", "layout");
  return { dryRun: false, result };
}

/**
 * Desfaz uma importação: apaga só os lançamentos que ela criou e que ninguém editou depois.
 * Os editados e os de mês fechado ficam, e o resultado diz quantos.
 */
export async function undoImport(id: string): Promise<{ error: string } | { removed: number; kept: number }> {
  const user = await requireUser();
  const hid = user.householdId;
  if (!isUUID(id)) return { error: "Importação inválida." };
  const [batch] = await db.select().from(importBatches).where(and(eq(importBatches.id, id), eq(importBatches.householdId, hid)));
  if (!batch) return { error: "Importação não encontrada." };
  if (batch.undoneAt) return { error: "Esta importação já foi desfeita." };
  const rows = await db
    .select({ id: transactions.id, date: transactions.date, updatedAt: transactions.updatedAt })
    .from(transactions)
    .where(and(eq(transactions.householdId, hid), eq(transactions.importBatchId, id)));
  const closedMonths = new Set<string>();
  for (const m of new Set(rows.map((r) => monthOf(r.date)))) if (await activeClosing(hid, m)) closedMonths.add(m);
  const removable = rows.filter((r) => r.updatedAt === null && !closedMonths.has(monthOf(r.date))).map((r) => r.id);
  await db.transaction(async (tx) => {
    for (let i = 0; i < removable.length; i += 500) {
      await tx.delete(transactions).where(and(eq(transactions.householdId, hid), isNull(transactions.updatedAt), inArray(transactions.id, removable.slice(i, i + 500))));
    }
    await tx.update(importBatches).set({ undoneAt: new Date(), undoneCount: removable.length }).where(eq(importBatches.id, id));
  });
  revalidatePath("/", "layout");
  return { removed: removable.length, kept: rows.length - removable.length };
}
