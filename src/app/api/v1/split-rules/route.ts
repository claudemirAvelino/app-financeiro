import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { splitRules } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { normalizeDescription } from "@/lib/import";
import { applySplitRules } from "@/lib/splitRules";

const bodySchema = z.object({
  /** Trecho da descrição da despesa (sem diferenciar maiúsculas e acentos). */
  pattern: z.string().trim().min(3).max(80),
  /** Nome da pessoa como aparece no Pix dela. */
  person: z.string().trim().min(2).max(40),
  /** Parte da pessoa, em % do valor do gasto. */
  percent: z.number().gt(0).lt(100),
});

const view = (r: typeof splitRules.$inferSelect) => ({ id: r.id, pattern: r.pattern, person: r.person, percent: r.shareBps / 100 });

/** Divisões automáticas cadastradas. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return denied(request);
  const rows = await db.select().from(splitRules).where(eq(splitRules.householdId, auth.householdId));
  return Response.json({ splitRules: rows.map(view) });
}

/**
 * Cria (ou atualiza) uma divisão automática e já aplica aos gastos dos últimos meses: divide os
 * que casam com o trecho e marca como pagas as partes para as quais já chegou o Pix da pessoa.
 */
export async function POST(request: Request) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    const i = body.error.issues[0];
    return Response.json({ error: `${i.path.join(".") || "corpo"}: ${i.message}` }, { status: 400 });
  }
  const { pattern, person, percent } = body.data;
  const shareBps = Math.round(percent * 100);
  const all = await db.select().from(splitRules).where(eq(splitRules.householdId, auth.householdId));
  const same = all.find((r) => normalizeDescription(r.pattern) === normalizeDescription(pattern));
  let rule;
  if (same) [rule] = await db.update(splitRules).set({ person, shareBps }).where(eq(splitRules.id, same.id)).returning();
  else [rule] = await db.insert(splitRules).values({ householdId: auth.householdId, pattern, person, shareBps }).returning();
  const applied = await applySplitRules(auth.householdId);
  return Response.json({ splitRule: view(rule), status: same ? "updated" : "created", ...applied });
}
