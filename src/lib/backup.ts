import "server-only";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { accounts, budgets, categories, centers, goals, recurrences, rules, scenarios, splits, transactions } from "@/db/schema";

export const BACKUP_VERSION = 1;

const TABLES = { accounts, categories, centers, recurrences, transactions, budgets, goals, rules, splits, scenarios } as const;
type TableName = keyof typeof TABLES;
export type Backup = { version: number; exportedAt: string } & Record<TableName, Record<string, unknown>[]>;

/** Cópia completa dos dados da família. Não inclui usuários, senhas, sessões, chaves de acesso nem conexões bancárias. */
export async function exportBackup(householdId: string): Promise<Backup> {
  const out = { version: BACKUP_VERSION, exportedAt: new Date().toISOString() } as Backup;
  for (const name of Object.keys(TABLES) as TableName[]) {
    const table = TABLES[name];
    out[name] = (await db.select().from(table).where(eq(table.householdId, householdId))) as Record<string, unknown>[];
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Colunas que apontam para outro registro da cópia e precisam do id novo.
const REFS = ["accountId", "toAccountId", "categoryId", "centerId", "recurrenceId", "transactionId", "paymentTransactionId"];
// Colunas de data e hora, que no JSON viram texto.
const TIMES = ["createdAt", "updatedAt"];

/**
 * Restaura uma cópia numa família sem lançamentos (as contas e categorias criadas no cadastro
 * dão lugar às da cópia). Tudo recebe ids novos e
 * as ligações entre os registros são refeitas. Grava tudo ou nada.
 */
export async function restoreBackup(householdId: string, userId: string, data: unknown): Promise<{ error: string } | { restored: Record<string, number> }> {
  const b = data as Partial<Backup> | null;
  if (!b || typeof b !== "object" || b.version !== BACKUP_VERSION) return { error: "Arquivo não é uma cópia do Meu Financeiro (versão não reconhecida)." };
  for (const name of Object.keys(TABLES) as TableName[]) {
    if (!Array.isArray(b[name])) return { error: `Cópia incompleta: falta "${name}".` };
    if (b[name]!.length > 200_000) return { error: "Cópia grande demais." };
  }
  const [{ n }] = await db
    .select({ n: sql<number>`(select count(*) from recurrences where household_id = ${householdId})::int + (select count(*) from transactions where household_id = ${householdId})::int` })
    .from(sql`(select 1) as one`);
  if (n > 0) return { error: "A restauração só é feita numa família vazia, sem nenhum lançamento, para nunca misturar ou sobrescrever dados." };

  const ids = new Map<string, string>();
  for (const name of Object.keys(TABLES) as TableName[]) {
    for (const row of b[name]!) {
      if (typeof row?.id !== "string" || !UUID.test(row.id)) return { error: `Registro sem identificador válido em "${name}".` };
      ids.set(row.id, randomUUID());
    }
  }
  const groups = new Map<string, string>();
  const prepare = (row: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...row, id: ids.get(row.id as string), householdId };
    for (const k of REFS) if (typeof out[k] === "string") out[k] = ids.get(out[k] as string) ?? null;
    for (const k of TIMES) out[k] = typeof out[k] === "string" ? new Date(out[k] as string) : undefined;
    // Ligações com o banco, com a importação e com usuários não valem na família nova.
    if ("pluggyAccountId" in out) { out.pluggyAccountId = null; out.connectionId = null; }
    if ("importBatchId" in out) { out.importBatchId = null; out.updatedBy = null; out.createdBy = userId; }
    if (typeof out.installmentGroup === "string") {
      if (!groups.has(out.installmentGroup)) groups.set(out.installmentGroup, randomUUID());
      out.installmentGroup = groups.get(out.installmentGroup);
    }
    return out;
  };
  const restored: Record<string, number> = {};
  try {
    await db.transaction(async (tx) => {
      // Contas e categorias criadas no cadastro (ainda sem uso) dão lugar às da cópia.
      await tx.delete(accounts).where(eq(accounts.householdId, householdId));
      await tx.delete(categories).where(eq(categories.householdId, householdId));
      for (const name of Object.keys(TABLES) as TableName[]) {
        const rows = b[name]!.map(prepare);
        for (let i = 0; i < rows.length; i += 500) await tx.insert(TABLES[name]).values(rows.slice(i, i + 500) as never);
        restored[name] = rows.length;
      }
    });
  } catch {
    return { error: "A cópia tem dados inválidos e nada foi gravado." };
  }
  return { restored };
}
