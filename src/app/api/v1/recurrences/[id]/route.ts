import { and, eq, gte, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { recurrences, transactions } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { addDays, todayISO } from "@/lib/dates";
import { isUUID } from "@/lib/guards";
import { settleInParts } from "@/lib/settle";

type Context = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    amountCents: z.number().int().positive().max(1_000_000_000),
    description: z.string().trim().min(1).max(200),
    /** Dia do mês do vencimento (ou do crédito). Em mês mais curto, vale o último dia. */
    day: z.number().int().min(1).max(31),
    /** Trecho do extrato (nome de quem recebe ou paga) que dá baixa sozinho nesta conta; null desliga. */
    matchPattern: z.string().trim().max(60).refine((v) => v.replace(/[^\p{L}\p{N}]/gu, "").length >= 3, "use pelo menos 3 letras").nullable(),
    /** O valor muda todo mês (água, luz): a previsão é só uma estimativa. */
    variable: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "informe ao menos um campo");

/** Mesma data, no dia pedido (limitado ao último dia do mês). */
function withDay(iso: string, day: number): string {
  const [y, m] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${iso.slice(0, 8)}${String(Math.min(day, last)).padStart(2, "0")}`;
}

async function find(householdId: string, id: string) {
  if (!isUUID(id)) return null;
  const [rec] = await db.select().from(recurrences).where(and(eq(recurrences.id, id), eq(recurrences.householdId, householdId)));
  return rec ?? null;
}

/** Lançamentos da conta fixa que ainda podem mudar: não pagos ou futuros. */
const openRows = (id: string) =>
  and(eq(transactions.recurrenceId, id), or(eq(transactions.paid, false), gte(transactions.date, addDays(todayISO(), 1))));

/** Altera valor, descrição ou dia de uma conta fixa; reflete nos lançamentos ainda não pagos. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const rec = await find(auth.householdId, (await params).id);
  if (!rec) return Response.json({ error: "Conta fixa não encontrada." }, { status: 404 });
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
  if (d.day !== undefined && rec.frequency === "weekly") return Response.json({ error: "Conta semanal não tem dia do mês." }, { status: 400 });

  const moved: { id: string; from: string; to: string }[] = [];
  await db.transaction(async (tx) => {
    const set: Partial<typeof recurrences.$inferInsert> = {};
    const txSet: Partial<typeof transactions.$inferInsert> = {};
    if (d.amountCents !== undefined) { set.amount = d.amountCents; txSet.amount = d.amountCents; }
    if (d.description !== undefined) { set.description = d.description; txSet.description = d.description; }
    if (d.matchPattern !== undefined) set.matchPattern = d.matchPattern;
    if (d.variable !== undefined) set.variable = d.variable;
    if (Object.keys(txSet).length) await tx.update(transactions).set(txSet).where(openRows(rec.id));
    if (d.day !== undefined) {
      set.startDate = withDay(rec.startDate, d.day);
      const rows = await tx.select({ id: transactions.id, date: transactions.date }).from(transactions).where(openRows(rec.id));
      let last = rec.generatedUntil;
      for (const r of rows) {
        const to = withDay(r.date, d.day);
        if (to !== r.date) {
          await tx.update(transactions).set({ date: to }).where(eq(transactions.id, r.id));
          moved.push({ id: r.id, from: r.date, to });
        }
        if (!last || to > last) last = to;
      }
      // Sem isto, o mês já gerado no dia antigo seria gerado de novo no dia novo.
      set.generatedUntil = last;
    }
    await tx.update(recurrences).set(set).where(eq(recurrences.id, rec.id));
  });
  // Com o texto do extrato definido, os pagamentos que já vieram do banco dão baixa na hora.
  const settled = d.matchPattern ? await settleInParts(auth.householdId) : 0;
  const [after] = await db.select().from(recurrences).where(eq(recurrences.id, rec.id));
  return Response.json({
    recurrence: {
      id: after.id, description: after.description, amountCents: after.amount, frequency: after.frequency, startDate: after.startDate,
      matchPattern: after.matchPattern, variable: after.variable,
    },
    moved,
    settled,
  });
}

/** Encerra uma conta fixa: apaga os lançamentos ainda não pagos e para de gerar novos. Os pagos ficam. */
export async function DELETE(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const rec = await find(auth.householdId, (await params).id);
  if (!rec) return Response.json({ error: "Conta fixa não encontrada." }, { status: 404 });
  let removed = 0;
  await db.transaction(async (tx) => {
    removed = (await tx.delete(transactions).where(openRows(rec.id)).returning({ id: transactions.id })).length;
    await tx.delete(recurrences).where(eq(recurrences.id, rec.id));
  });
  return Response.json({ ended: { id: rec.id, description: rec.description }, removedTransactions: removed });
}
