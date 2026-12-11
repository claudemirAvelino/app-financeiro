import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bankConnections } from "@/db/schema";
import { authenticateApi } from "@/lib/apiAuth";
import { pluggyConfigured } from "@/lib/pluggy/client";
import { syncConnection } from "@/lib/pluggy/sync";

export const maxDuration = 300;

/** Sincroniza agora todos os bancos conectados da família e devolve o que cada banco informou. */
export async function POST(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return Response.json({ error: "Chave de acesso inválida." }, { status: 401 });
  if (!pluggyConfigured()) return Response.json({ error: "Pluggy não configurado." }, { status: 503 });
  const conns = await db.select().from(bankConnections).where(eq(bankConnections.householdId, auth.householdId));
  const results = [];
  for (const conn of conns) {
    try {
      results.push({ connection: conn.connectorName, ...(await syncConnection(conn, { userId: auth.userId })) });
    } catch (e) {
      results.push({ connection: conn.connectorName, error: e instanceof Error ? e.message : "erro" });
    }
  }
  return Response.json({ results });
}
