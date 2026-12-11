"use server";

import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { transactions } from "@/db/schema";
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
): Promise<{ error: string } | { imported: number; ignored: number }> {
  const user = await requireUser();
  const hid = user.householdId;
  const account = isUUID(accountId) ? await ownedAccount(hid, accountId) : null;
  if (!account) return { error: "Conta inválida." };
  if (!Array.isArray(rows) || rows.length === 0) return { error: "Nenhum lançamento selecionado." };
  if (rows.length > MAX_ROWS) return { error: "Lançamentos demais de uma vez." };
  const kindOf = new Map((await getCategories(hid)).map((c) => [c.id, c.kind]));
  const isCard = account.type === "credit_card";

  const values = [];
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
  const inserted = await db
    .insert(transactions)
    .values(values)
    .onConflictDoNothing({ target: [transactions.householdId, transactions.importHash] })
    .returning({ id: transactions.id });
  revalidatePath("/", "layout");
  return { imported: inserted.length, ignored: values.length - inserted.length };
}
