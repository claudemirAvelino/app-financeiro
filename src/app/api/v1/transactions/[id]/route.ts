import { and, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts, categories, centers, transactions } from "@/db/schema";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { invoiceMonthFor } from "@/lib/cards";
import { closedMonthError } from "@/lib/closing";
import { isISODate } from "@/lib/dates";
import { isUUID } from "@/lib/guards";

type Context = { params: Promise<{ id: string }> };
type Row = typeof transactions.$inferSelect;

const patchSchema = z
  .object({
    /** Converte o lançamento: despesa ou receita vira transferência (informe a outra conta) e vice-versa. */
    type: z.enum(["income", "expense", "transfer"]),
    amountCents: z.number().int().positive().max(1_000_000_000),
    date: z.string().refine(isISODate, "data inválida (use AAAA-MM-DD)"),
    description: z.string().trim().min(1).max(200),
    /** Nome da conta ou cartão de origem. */
    account: z.string().trim().min(1),
    /** Nome da conta de destino (só para transferências). */
    toAccount: z.string().trim().min(1),
    /** Nome da categoria; null tira a categoria. */
    category: z.string().trim().min(1).nullable(),
    /** Nome do centro de custo ou projeto; null desvincula. */
    center: z.string().trim().min(1).nullable(),
    paid: z.boolean(),
    /** Fatura (AAAA-MM) a que o lançamento pertence; null desvincula. */
    invoiceMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(),
    notes: z.string().max(1000).nullable(),
    /** null desliga da conta fixa um pagamento vindo do banco (ex.: boleto atrasado que não é a conta do mês). */
    recurrence: z.null(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "informe ao menos um campo");

const view = (t: Row) => ({
  id: t.id, type: t.type, amountCents: t.amount, date: t.date, description: t.description,
  accountId: t.accountId, toAccountId: t.toAccountId, categoryId: t.categoryId, centerId: t.centerId,
  paid: t.paid, invoiceMonth: t.invoiceMonth, installmentNumber: t.installmentNumber, installmentTotal: t.installmentTotal,
});

async function find(householdId: string, id: string): Promise<Row | null> {
  if (!isUUID(id)) return null;
  const [tx] = await db.select().from(transactions).where(and(eq(transactions.id, id), eq(transactions.householdId, householdId)));
  return tx ?? null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Altera campos de um lançamento. Exige chave com permissão de cadastro e mês aberto. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const tx = await find(auth.householdId, (await params).id);
  if (!tx) return Response.json({ error: "Lançamento não encontrado." }, { status: 404 });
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
  const closed = await closedMonthError(auth.householdId, tx.date, d.date);
  if (closed) return Response.json({ error: closed }, { status: 409 });

  const set: Partial<typeof transactions.$inferInsert> = { updatedAt: new Date(), updatedBy: auth.userId };
  if (d.amountCents !== undefined) set.amount = d.amountCents;
  if (d.date !== undefined) set.date = d.date;
  if (d.description !== undefined) set.description = d.description;
  if (d.paid !== undefined) set.paid = d.paid;
  if (d.notes !== undefined) set.notes = d.notes;
  if (d.recurrence === null && tx.recurrenceId) {
    if (!tx.paid || !tx.importHash) return Response.json({ error: "Só pagamento vindo do banco pode ser desligado da conta fixa." }, { status: 400 });
    set.recurrenceId = null;
    set.bill = false;
  }

  const accs = await db.select().from(accounts).where(eq(accounts.householdId, auth.householdId));
  const byName = (name: string) => accs.find((a) => !a.archived && same(a.name, name));
  let account = accs.find((a) => a.id === tx.accountId);
  if (d.account !== undefined) {
    account = byName(d.account);
    if (!account) return Response.json({ error: `conta "${d.account}" não existe` }, { status: 400 });
    set.accountId = account.id;
  }
  const type = d.type ?? tx.type;
  if (d.type !== undefined && d.type !== tx.type) {
    if (tx.installmentGroup || tx.recurrenceId) return Response.json({ error: "Parcelas e contas fixas não podem mudar de tipo." }, { status: 400 });
    set.type = d.type;
    set.categoryId = null;
    if (d.type === "transfer") { set.fixed = false; set.bill = false; }
    else set.toAccountId = null;
  }
  if (d.toAccount !== undefined) {
    if (type !== "transfer") return Response.json({ error: "toAccount só vale para transferências." }, { status: 400 });
    const to = byName(d.toAccount);
    if (!to) return Response.json({ error: `conta "${d.toAccount}" não existe` }, { status: 400 });
    set.toAccountId = to.id;
  }
  const toId = set.toAccountId !== undefined ? set.toAccountId : tx.toAccountId;
  if (type === "transfer" && !toId) return Response.json({ error: "Transferência precisa de toAccount." }, { status: 400 });
  if ((set.accountId ?? tx.accountId) === toId) {
    return Response.json({ error: "Origem e destino não podem ser a mesma conta." }, { status: 400 });
  }
  if (d.category !== undefined) {
    if (d.category === null) set.categoryId = null;
    else {
      if (type === "transfer") return Response.json({ error: "Transferência não tem categoria." }, { status: 400 });
      const kind = type === "income" ? "income" : "expense";
      const all = await db.select().from(categories).where(eq(categories.householdId, auth.householdId));
      const cat = all.find((c) => c.kind === kind && same(c.name, d.category!));
      if (!cat) return Response.json({ error: `categoria "${d.category}" não existe` }, { status: 400 });
      set.categoryId = cat.id;
    }
  }
  if (d.center !== undefined) {
    if (d.center === null) set.centerId = null;
    else {
      const all = await db.select().from(centers).where(eq(centers.householdId, auth.householdId));
      const center = all.find((c) => same(c.name, d.center!));
      if (!center) return Response.json({ error: `centro "${d.center}" não existe` }, { status: 400 });
      set.centerId = center.id;
    }
  }
  if (d.invoiceMonth !== undefined) set.invoiceMonth = d.invoiceMonth;
  else if (d.type !== undefined && d.type !== tx.type) {
    // Ao mudar de tipo, a fatura é recalculada: compra em cartão entra na fatura; o resto sai.
    set.invoiceMonth = type !== "transfer" && account?.type === "credit_card"
      ? invoiceMonthFor(d.date ?? tx.date, account.closingDay ?? 1, account.dueDay ?? 10)
      : null;
  } else if (tx.type !== "transfer" && (d.date !== undefined || d.account !== undefined)) {
    // Compra que muda de data ou de conta vai para a fatura certa (ou sai de fatura, se não for cartão).
    set.invoiceMonth = account?.type === "credit_card"
      ? invoiceMonthFor(d.date ?? tx.date, account.closingDay ?? 1, account.dueDay ?? 10)
      : null;
  }
  const [updated] = await db.update(transactions).set(set).where(eq(transactions.id, tx.id)).returning();
  return Response.json({ before: view(tx), transaction: view(updated) });
}

/**
 * Exclui um lançamento. Com `?scope=following`, exclui também as parcelas seguintes do mesmo
 * parcelamento. Devolve o que foi excluído, para conferência. Exige permissão de cadastro e mês aberto.
 */
export async function DELETE(request: Request, { params }: Context) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);
  const tx = await find(auth.householdId, (await params).id);
  if (!tx) return Response.json({ error: "Lançamento não encontrado." }, { status: 404 });
  const following = new URL(request.url).searchParams.get("scope") === "following" && tx.installmentGroup && tx.installmentNumber;
  const where = following
    ? and(
        eq(transactions.householdId, auth.householdId),
        eq(transactions.installmentGroup, tx.installmentGroup!),
        gte(transactions.installmentNumber, tx.installmentNumber!),
      )
    : eq(transactions.id, tx.id);
  const targets = await db.select().from(transactions).where(where);
  const closed = await closedMonthError(auth.householdId, ...targets.map((t) => t.date));
  if (closed) return Response.json({ error: closed }, { status: 409 });
  const deleted = await db.delete(transactions).where(where).returning();
  return Response.json({ deleted: deleted.map(view) });
}
