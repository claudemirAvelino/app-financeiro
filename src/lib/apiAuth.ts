import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { apiAudit, apiKeys } from "@/db/schema";

export type ApiScope = "read" | "write";
export const RATE_LIMIT_PER_MINUTE = 120;

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

type Refusal = { status: 401 | 403 | 429; error: string };
const refusals = new WeakMap<Request, Refusal>();

/**
 * Valida "Authorization: Bearer fin_…" e devolve a família e o usuário donos da chave.
 * Confere validade, permissão (read para consultar, write para cadastrar) e limite de uso, e
 * registra o acesso na auditoria (só operação e resultado, nunca o conteúdo).
 */
export async function authenticateApi(request: Request, scope: ApiScope = "read"): Promise<{ householdId: string; userId: string } | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(fin_[A-Za-z0-9_-]{20,})$/.exec(header.trim());
  if (!match) return null;
  const [key] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hashApiKey(match[1])));
  if (!key) return null;
  const operation = `${request.method} ${new URL(request.url).pathname}`.slice(0, 120);
  const log = (status: "ok" | "denied") =>
    db.insert(apiAudit).values({ householdId: key.householdId, apiKeyId: key.id, keyName: key.name, operation, status });
  const refuse = async (r: Refusal) => {
    refusals.set(request, r);
    await log("denied");
    return null;
  };
  if (key.expiresAt && key.expiresAt < new Date()) return refuse({ status: 401, error: "Chave de acesso vencida." });
  if (!key.scopes.split(",").includes(scope)) {
    return refuse({ status: 403, error: scope === "write" ? "Esta chave só pode consultar. Crie uma chave com permissão de cadastro." : "Esta chave não tem permissão de consulta." });
  }
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apiAudit)
    .where(and(eq(apiAudit.apiKeyId, key.id), gte(apiAudit.createdAt, new Date(Date.now() - 60_000))));
  if (n >= RATE_LIMIT_PER_MINUTE) {
    refusals.set(request, { status: 429, error: `Muitas chamadas: o limite é de ${RATE_LIMIT_PER_MINUTE} por minuto por chave.` });
    return null;
  }
  await Promise.all([log("ok"), db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id))]);
  return { householdId: key.householdId, userId: key.userId };
}

/** Resposta de erro para quando authenticateApi devolve null. */
export function denied(request: Request): Response {
  const r = refusals.get(request) ?? { status: 401 as const, error: "Chave de acesso inválida." };
  return Response.json({ error: r.error }, { status: r.status, headers: r.status === 429 ? { "Retry-After": "60" } : undefined });
}
