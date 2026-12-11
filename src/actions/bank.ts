"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { accounts, bankConnections } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { isUUID } from "@/lib/guards";
import { createConnectToken, deleteItem, fetchItem, pluggyConfigured } from "@/lib/pluggy/client";
import { syncConnection } from "@/lib/pluggy/sync";

const NOT_CONFIGURED = "A integração com o Pluggy ainda não foi configurada neste servidor.";
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Não consegui falar com o Pluggy.");

async function ownedConnection(householdId: string, id: string) {
  if (!isUUID(id)) return null;
  const [c] = await db
    .select()
    .from(bankConnections)
    .where(and(eq(bankConnections.id, id), eq(bankConnections.householdId, householdId)));
  return c ?? null;
}

/** Token de uso único para abrir o widget do Pluggy (nova conexão ou reconexão de uma existente). */
export async function startBankConnection(connectionId?: string): Promise<{ error: string } | { token: string; itemId?: string }> {
  const user = await requireUser();
  if (!pluggyConfigured()) return { error: NOT_CONFIGURED };
  try {
    if (connectionId) {
      const conn = await ownedConnection(user.householdId, connectionId);
      if (!conn) return { error: "Conexão não encontrada." };
      return { token: await createConnectToken(user.householdId, conn.itemId), itemId: conn.itemId };
    }
    return { token: await createConnectToken(user.householdId) };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

export type BankSyncResult = { error: string } | { imported: number; newAccounts: number };

/** Chamado quando o widget termina: confere no Pluggy que a conexão é desta família, grava e sincroniza. */
export async function finishBankConnection(itemId: string): Promise<BankSyncResult> {
  const user = await requireUser();
  if (!pluggyConfigured()) return { error: NOT_CONFIGURED };
  if (typeof itemId !== "string" || !/^[0-9a-f-]{36}$/i.test(itemId)) return { error: "Conexão inválida." };
  try {
    const item = await fetchItem(itemId);
    // Conexões criadas fora do app (painel do Pluggy) vêm sem dono e podem ser adotadas;
    // as de outra família, nunca.
    if (item.clientUserId && item.clientUserId !== user.householdId) return { error: "Esta conexão não pertence à sua família." };
    const [conn] = await db
      .insert(bankConnections)
      .values({ householdId: user.householdId, itemId, connectorName: item.connector?.name ?? "Banco", status: item.status })
      .onConflictDoUpdate({ target: bankConnections.itemId, set: { status: item.status, lastError: null } })
      .returning();
    if (conn.householdId !== user.householdId) return { error: "Esta conexão não pertence à sua família." };
    const r = await syncConnection(conn, { userId: user.id });
    return { imported: r.imported, newAccounts: r.newAccounts };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    revalidatePath("/", "layout");
  }
}

export async function syncBankConnection(connectionId: string): Promise<BankSyncResult> {
  const user = await requireUser();
  if (!pluggyConfigured()) return { error: NOT_CONFIGURED };
  const conn = await ownedConnection(user.householdId, connectionId);
  if (!conn) return { error: "Conexão não encontrada." };
  try {
    const r = await syncConnection(conn, { refresh: true, userId: user.id });
    return { imported: r.imported, newAccounts: r.newAccounts };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    revalidatePath("/", "layout");
  }
}

/** Remove a conexão no Pluggy (revoga o acesso) e aqui. As contas e os lançamentos já importados ficam. */
export async function disconnectBank(connectionId: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const conn = await ownedConnection(user.householdId, connectionId);
  if (!conn) return { error: "Conexão não encontrada." };
  if (pluggyConfigured()) {
    try {
      await deleteItem(conn.itemId);
    } catch (e) {
      // 404 = já não existe lá; qualquer outro erro mantém a conexão para a pessoa tentar de novo.
      if (!(e instanceof Error && "status" in e && e.status === 404)) return { error: errorMessage(e) };
    }
  }
  await db.update(accounts).set({ pluggyAccountId: null }).where(eq(accounts.connectionId, conn.id));
  await db.delete(bankConnections).where(eq(bankConnections.id, conn.id));
  revalidatePath("/", "layout");
  return {};
}
