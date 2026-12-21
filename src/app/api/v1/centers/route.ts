import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { centers } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { isISODate } from "@/lib/dates";

const bodySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    /** center: centro de custo (orçamento por mês). project: projeto com começo, fim e orçamento total. */
    kind: z.enum(["center", "project"]).default("center"),
    budgetCents: z.number().int().positive().max(1_000_000_000).optional(),
    startDate: z.string().refine(isISODate, "data inválida (use AAAA-MM-DD)").optional(),
    endDate: z.string().refine(isISODate, "data inválida (use AAAA-MM-DD)").optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Cria um centro de custo ou projeto. Reenviar o mesmo nome não duplica. */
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
  const d = body.data;
  if (d.startDate && d.endDate && d.endDate < d.startDate) return Response.json({ error: "O fim não pode ser antes do início." }, { status: 400 });
  const all = await db.select().from(centers).where(eq(centers.householdId, auth.householdId));
  const existing = all.find((c) => same(c.name, d.name));
  if (existing) return Response.json({ center: { id: existing.id, name: existing.name, kind: existing.kind }, status: "existing" });
  const [created] = await db
    .insert(centers)
    .values({
      householdId: auth.householdId, name: d.name, kind: d.kind, budget: d.budgetCents ?? null,
      startDate: d.startDate ?? null, endDate: d.endDate ?? null, notes: d.notes || null,
    })
    .returning();
  return Response.json({ center: { id: created.id, name: created.name, kind: created.kind }, status: "created" }, { status: 201 });
}
