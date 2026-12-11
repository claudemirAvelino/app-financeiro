import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { bankConnections, transactions } from "@/db/schema";
import { pluggyConfigured } from "@/lib/pluggy/client";
import { PAYMENT_HASH_PREFIX } from "@/lib/pluggy/map";
import { syncConnection } from "@/lib/pluggy/sync";
import { validPluggySignature } from "@/lib/pluggy/webhook";

export const maxDuration = 60;

const SYNC_EVENTS = new Set([
  "item/created", "item/updated", "item/error", "item/login_succeeded",
  "item/waiting_user_input", "item/waiting_user_action",
  "transactions/created", "transactions/updated",
]);

/**
 * Avisos do Pluggy. O aviso só diz "tem novidade neste item": os dados são sempre buscados
 * na API do Pluggy com as credenciais do servidor, nunca lidos do corpo do aviso.
 * O Pluggy espera resposta em poucos segundos, então a sincronização roda depois de responder.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  const secret = process.env.PLUGGY_WEBHOOK_SECRET;
  const signed = Boolean(secret) && validPluggySignature(raw, request.headers.get("x-pluggy-signature"), secret!);
  if (secret && !signed) return Response.json({ error: "Assinatura inválida." }, { status: 401 });

  let body: { event?: unknown; itemId?: unknown; transactionIds?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const event = typeof body.event === "string" ? body.event : "";
  const itemId = typeof body.itemId === "string" ? body.itemId : "";
  if (!itemId || !pluggyConfigured()) return Response.json({ ok: true });
  const [conn] = await db.select().from(bankConnections).where(eq(bankConnections.itemId, itemId));
  if (!conn) return Response.json({ ok: true });

  if (SYNC_EVENTS.has(event)) {
    after(async () => {
      try {
        await syncConnection(conn);
      } catch {}
    });
  } else if (event === "transactions/deleted" && signed && Array.isArray(body.transactionIds)) {
    // Apagar só com assinatura conferida: aqui o corpo do aviso decide o que sai.
    const ids = body.transactionIds.filter((x): x is string => typeof x === "string").slice(0, 500);
    const hashes = ids.flatMap((id) => [`pluggy:${id}`, `${PAYMENT_HASH_PREFIX}${id}`]);
    if (hashes.length) {
      await db
        .delete(transactions)
        .where(and(eq(transactions.householdId, conn.householdId), inArray(transactions.importHash, hashes)));
    }
  }
  return Response.json({ ok: true });
}
