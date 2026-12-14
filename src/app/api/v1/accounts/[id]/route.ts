import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { isUUID } from "@/lib/guards";

type Context = { params: Promise<{ id: string }> };

// Só entre os tipos do dia a dia: cartão, investimento, bem e dívida têm campos próprios.
const DAILY = ["checking", "savings", "cash", "benefit"] as const;

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    /** Troca entre conta corrente, poupança, dinheiro e vale/benefício. */
    type: z.enum(DAILY),
    archived: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "informe ao menos um campo");

/** Altera nome, tipo (entre os do dia a dia) ou arquiva uma conta. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const { id } = await params;
  const [account] = isUUID(id) ? await db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.householdId, auth.householdId))) : [];
  if (!account) return Response.json({ error: "Conta não encontrada." }, { status: 404 });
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
  if (d.type !== undefined && !(DAILY as readonly string[]).includes(account.type)) {
    return Response.json({ error: "Só contas do dia a dia (corrente, poupança, dinheiro, vale) podem mudar de tipo." }, { status: 400 });
  }
  if (d.type === "benefit" && account.connectionId) return Response.json({ error: "Conta ligada a um banco não pode virar vale." }, { status: 400 });
  const [updated] = await db.update(accounts).set(d).where(eq(accounts.id, account.id)).returning();
  return Response.json({ account: { id: updated.id, name: updated.name, type: updated.type, archived: updated.archived } });
}
