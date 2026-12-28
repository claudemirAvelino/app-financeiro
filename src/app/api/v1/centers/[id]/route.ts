import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { centers } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { isISODate, todayISO } from "@/lib/dates";
import { isUUID } from "@/lib/guards";

type Context = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    notes: z.string().trim().max(2000).nullable(),
    /** Projeto em sociedade: nome de quem divide; null desfaz a sociedade. */
    partnerName: z.string().trim().min(1).max(40).nullable(),
    /** Parte do sócio, em %. */
    partnerPercent: z.number().gt(0).lt(100),
    /** Total que o sócio pagou direto, sem passar pelas contas daqui. */
    partnerPaidCents: z.number().int().min(0).max(1_000_000_000),
    /** Preço de venda do projeto de revenda; null tira. Sem soldOn é estimativa. */
    salePriceCents: z.number().int().positive().max(1_000_000_000).nullable(),
    /** Data em que foi vendido; null volta a ser estimativa. */
    soldOn: z.string().refine((v) => isISODate(v) && v <= todayISO(), "data inválida ou no futuro (use AAAA-MM-DD)").nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "informe ao menos um campo");

/** Altera a sociedade e as anotações de um projeto. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const { id } = await params;
  const [center] = isUUID(id) ? await db.select().from(centers).where(and(eq(centers.id, id), eq(centers.householdId, auth.householdId))) : [];
  if (!center) return Response.json({ error: "Projeto não encontrado." }, { status: 404 });
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const body = patchSchema.safeParse(json);
  if (!body.success) {
    const i = body.error.issues[0];
    return Response.json({ error: `${i.path.join(".") || "corpo"}: ${i.message}` }, { status: 400 });
  }
  const d = body.data;
  const set: Partial<typeof centers.$inferInsert> = {};
  if (d.notes !== undefined) set.notes = d.notes || null;
  if (d.partnerName === null) Object.assign(set, { partnerName: null, partnerShareBps: null, partnerPaid: null });
  else if (d.partnerName !== undefined || d.partnerPercent !== undefined || d.partnerPaidCents !== undefined) {
    if (center.kind !== "project") return Response.json({ error: "Só projeto pode ter sócio." }, { status: 400 });
    const name = d.partnerName ?? center.partnerName;
    if (!name) return Response.json({ error: "Informe partnerName." }, { status: 400 });
    set.partnerName = name;
    set.partnerShareBps = d.partnerPercent !== undefined ? Math.round(d.partnerPercent * 100) : center.partnerShareBps ?? 5000;
    if (d.partnerPaidCents !== undefined) set.partnerPaid = d.partnerPaidCents || null;
  }
  if (d.salePriceCents !== undefined || d.soldOn !== undefined) {
    if (center.kind !== "project") return Response.json({ error: "Só projeto pode ter venda." }, { status: 400 });
    set.salePrice = d.salePriceCents === undefined ? center.salePrice : d.salePriceCents;
    set.soldOn = d.soldOn === undefined ? center.soldOn : d.soldOn;
    if (set.soldOn && !set.salePrice) return Response.json({ error: "Informe salePriceCents." }, { status: 400 });
  }
  const [c] = await db.update(centers).set(set).where(eq(centers.id, center.id)).returning();
  return Response.json({
    center: {
      id: c.id, name: c.name, kind: c.kind, notes: c.notes, partnerName: c.partnerName,
      partnerPercent: c.partnerShareBps === null ? null : c.partnerShareBps / 100, partnerPaidCents: c.partnerPaid ?? 0,
      salePriceCents: c.salePrice, soldOn: c.soldOn,
    },
  });
}
