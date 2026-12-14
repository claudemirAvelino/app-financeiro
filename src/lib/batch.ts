import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts, categories, centers, rules, transactions } from "@/db/schema";
import { invoiceMonthFor } from "@/lib/cards";
import { closedMonthError } from "@/lib/closing";
import { insertNewTransaction } from "@/lib/createTx";
import { isISODate } from "@/lib/dates";
import { CATEGORY_COLORS } from "@/lib/defaults";
import { looksLikeInstallment, normalizeDescription } from "@/lib/import";

const date = z.string().refine(isISODate, "data inválida (use AAAA-MM-DD)");
const cents = z.number().int().positive().max(1_000_000_000);

const accountSchema = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(["checking", "savings", "cash", "credit_card", "investment", "asset", "loan", "benefit"]),
  initialBalanceCents: z.number().int().optional(),
  closingDay: z.number().int().min(1).max(31).optional(),
  dueDay: z.number().int().min(1).max(31).optional(),
  creditLimitCents: z.number().int().nonnegative().optional(),
  /** Só para bens (type asset): quanto custou, quando foi comprado e observações. */
  purchaseValueCents: z.number().int().nonnegative().optional(),
  purchasedOn: date.optional(),
  notes: z.string().max(1000).optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(["income", "expense"]),
});

const ruleSchema = z.object({
  /** Trecho da descrição do lançamento (sem diferenciar maiúsculas e acentos). */
  pattern: z.string().trim().min(3).max(80),
  category: z.string().trim().min(1),
  kind: z.enum(["income", "expense"]),
  /** true = o que casa com a regra é custo fixo mensal (assinatura, seguro…). */
  fixed: z.boolean().default(false),
  /** true = custo fixo mesmo quando parcelado (ex.: seguro que renova todo ano). */
  fixedInstallments: z.boolean().default(false),
});

const txSchema = z.object({
  /** Identificador de quem envia; reenviar o mesmo ref não duplica. */
  ref: z.string().min(1).max(100).optional(),
  type: z.enum(["income", "expense", "transfer"]),
  amountCents: cents,
  date,
  description: z.string().trim().min(1).max(200),
  /** Nome da conta ou cartão. */
  account: z.string().trim().min(1),
  toAccount: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  /** Nome de um centro de custo ou projeto já cadastrado. */
  center: z.string().trim().min(1).optional(),
  paid: z.boolean().default(true),
  notes: z.string().max(1000).optional(),
  paymentInfo: z.string().max(500).optional(),
  installments: z.number().int().min(1).max(72).default(1),
  repeat: z.enum(["none", "weekly", "monthly", "quarterly", "semiannual", "yearly"]).default("none"),
});

export const batchBodySchema = z.object({
  accounts: z.array(z.unknown()).max(50).default([]),
  categories: z.array(z.unknown()).max(100).default([]),
  rules: z.array(z.unknown()).max(100).default([]),
  transactions: z.array(z.unknown()).max(500).default([]),
});

export type BatchResult = { index: number; status: "created" | "exists" | "error"; message?: string; categorized?: number; fixed?: number; unfixed?: number };

export function batchIssue(e: z.ZodError): string {
  const i = e.issues[0];
  return `${i.path.join(".") || "item"}: ${i.message}`;
}

export type BatchOutput = { accounts: BatchResult[]; categories: BatchResult[]; rules: BatchResult[]; transactions: BatchResult[] };

/**
 * Cadastra contas, categorias, regras e lançamentos em lote. Cada item é independente e a resposta
 * diz, item a item, se foi criado, já existia ou deu erro. É o mesmo código para a API e para o
 * JSON colado na tela de importação. Com `dryRun` nada é gravado: só valida.
 */
export async function runBatch(
  hid: string, userId: string, data: z.infer<typeof batchBodySchema>, opts: { dryRun?: boolean; importBatchId?: string } = {},
): Promise<BatchOutput> {
  const dry = opts.dryRun === true;
  const out: BatchOutput = {
    accounts: [], categories: [], rules: [], transactions: [],
  };
  const load = () =>
    Promise.all([
      db.select().from(accounts).where(eq(accounts.householdId, hid)),
      db.select().from(categories).where(eq(categories.householdId, hid)),
    ]);
  let [accs, cats] = await load();
  // No ensaio (dryRun) as contas e categorias do próprio lote contam como existentes.
  const pendingAccounts: z.infer<typeof accountSchema>[] = [];
  const pendingCategories: z.infer<typeof categorySchema>[] = [];
  const same = (a: string, b: string) => normalizeDescription(a) === normalizeDescription(b);

  for (const [index, raw] of data.accounts.entries()) {
    const p = accountSchema.safeParse(raw);
    if (!p.success) { out.accounts.push({ index, status: "error", message: batchIssue(p.error) }); continue; }
    const a = p.data;
    if (accs.some((x) => same(x.name, a.name))) { out.accounts.push({ index, status: "exists" }); continue; }
    const isCard = a.type === "credit_card";
    if (isCard && (!a.closingDay || !a.dueDay)) {
      out.accounts.push({ index, status: "error", message: "cartão precisa de closingDay e dueDay" });
      continue;
    }
    if (dry) { pendingAccounts.push({ ...a }); out.accounts.push({ index, status: "created" }); continue; }
    await db.insert(accounts).values({
      householdId: hid, name: a.name, type: a.type,
      initialBalance: isCard ? 0 : a.initialBalanceCents ?? 0,
      closingDay: isCard ? a.closingDay : null,
      dueDay: isCard ? a.dueDay : null,
      creditLimit: isCard ? a.creditLimitCents ?? null : null,
      purchaseValue: a.type === "asset" ? a.purchaseValueCents ?? null : null,
      purchasedOn: a.type === "asset" ? a.purchasedOn ?? null : null,
      notes: a.notes ?? null,
    });
    out.accounts.push({ index, status: "created" });
  }

  for (const [index, raw] of data.categories.entries()) {
    const p = categorySchema.safeParse(raw);
    if (!p.success) { out.categories.push({ index, status: "error", message: batchIssue(p.error) }); continue; }
    const c = p.data;
    if (cats.some((x) => x.kind === c.kind && same(x.name, c.name))) { out.categories.push({ index, status: "exists" }); continue; }
    if (dry) { pendingCategories.push({ ...c }); out.categories.push({ index, status: "created" }); continue; }
    await db.insert(categories).values({
      householdId: hid, name: c.name, kind: c.kind, color: CATEGORY_COLORS[(cats.length + index) % CATEGORY_COLORS.length],
    });
    out.categories.push({ index, status: "created" });
  }

  if (data.accounts.length || data.categories.length) [accs, cats] = await load();

  // Regra de categorização: vale para os próximos lançamentos e para os já gravados que estão sem categoria.
  for (const [index, raw] of data.rules.entries()) {
    const p = ruleSchema.safeParse(raw);
    if (!p.success) { out.rules.push({ index, status: "error", message: batchIssue(p.error) }); continue; }
    const r = p.data;
    const cat = cats.find((c) => c.kind === r.kind && same(c.name, r.category));
    if (dry) {
      const known = cat || pendingCategories.some((c) => c.kind === r.kind && same(c.name, r.category));
      out.rules.push(known ? { index, status: "created" } : { index, status: "error", message: `categoria "${r.category}" (${r.kind}) não existe` });
      continue;
    }
    if (!cat) { out.rules.push({ index, status: "error", message: `categoria "${r.category}" (${r.kind}) não existe` }); continue; }
    const pattern = normalizeDescription(r.pattern);
    const existing = await db.select().from(rules).where(eq(rules.householdId, hid));
    const dup = existing.some((x) => x.categoryId === cat.id && normalizeDescription(x.pattern) === pattern);
    const dupRule = existing.find((x) => x.categoryId === cat.id && normalizeDescription(x.pattern) === pattern);
    if (!dupRule) await db.insert(rules).values({ householdId: hid, pattern: r.pattern, categoryId: cat.id, fixed: r.fixed, fixedInstallments: r.fixedInstallments });
    else if (r.fixed && (!dupRule.fixed || dupRule.fixedInstallments !== r.fixedInstallments)) {
      await db.update(rules).set({ fixed: true, fixedInstallments: r.fixedInstallments }).where(eq(rules.id, dupRule.id));
    }
    let marked = 0;
    let unmarked = 0;
    if (r.fixed) {
      // Parcelamento é custo temporário: nunca entra como custo fixo (e sai, se tiver entrado antes).
      const all = await db
        .select({ id: transactions.id, description: transactions.description, fixed: transactions.fixed, parts: transactions.installmentTotal })
        .from(transactions)
        .where(and(eq(transactions.householdId, hid), eq(transactions.type, r.kind)));
      const matches = all.filter((t) => normalizeDescription(t.description).includes(pattern));
      const temporary = (t: (typeof all)[number]) =>
        !r.fixedInstallments && ((t.parts ?? 1) > 1 || looksLikeInstallment(t.description));
      const hit = matches.filter((t) => !t.fixed && !temporary(t)).map((t) => t.id);
      const undo = matches.filter((t) => t.fixed && temporary(t)).map((t) => t.id);
      for (let i = 0; i < hit.length; i += 200) {
        await db.update(transactions).set({ fixed: true }).where(inArray(transactions.id, hit.slice(i, i + 200)));
      }
      for (let i = 0; i < undo.length; i += 200) {
        await db.update(transactions).set({ fixed: false }).where(inArray(transactions.id, undo.slice(i, i + 200)));
      }
      unmarked = undo.length;
      marked = hit.length;
    }
    const open = await db
      .select({ id: transactions.id, description: transactions.description })
      .from(transactions)
      .where(and(eq(transactions.householdId, hid), eq(transactions.type, r.kind), isNull(transactions.categoryId)));
    const ids = open.filter((t) => normalizeDescription(t.description).includes(pattern)).map((t) => t.id);
    for (const id of ids) await db.update(transactions).set({ categoryId: cat.id }).where(eq(transactions.id, id));
    out.rules.push({ index, status: dup ? "exists" : "created", categorized: ids.length, ...(r.fixed && { fixed: marked, unfixed: unmarked }) });
  }

  const centerList = data.transactions.length ? await db.select({ id: centers.id, name: centers.name }).from(centers).where(eq(centers.householdId, hid)) : [];
  const closedCache = new Map<string, string | null>();
  for (const [index, raw] of data.transactions.entries()) {
    const p = txSchema.safeParse(raw);
    if (!p.success) { out.transactions.push({ index, status: "error", message: batchIssue(p.error) }); continue; }
    const t = p.data;
    const fail = (message: string) => out.transactions.push({ index, status: "error", message });

    const account = accs.find((a) => same(a.name, t.account));
    if (dry && !account) {
      // Conta criada neste mesmo lote: no ensaio só dá para conferir os nomes.
      if (!pendingAccounts.some((a) => same(a.name, t.account))) { fail(`conta "${t.account}" não existe`); continue; }
      out.transactions.push({ index, status: "created" });
      continue;
    }
    if (!account) { fail(`conta "${t.account}" não existe`); continue; }
    const isCard = account.type === "credit_card";
    let toAccountId: string | null = null;
    let categoryId: string | null = null;
    let invoiceMonth: string | null = null;
    if (t.type === "transfer") {
      const to = t.toAccount ? accs.find((a) => same(a.name, t.toAccount!)) : undefined;
      if (!to) { fail("transferência precisa de toAccount existente"); continue; }
      if (to.id === account.id) { fail("origem e destino iguais"); continue; }
      toAccountId = to.id;
      if (to.type === "credit_card") invoiceMonth = invoiceMonthFor(t.date, to.closingDay ?? 1, to.dueDay ?? 10);
    } else {
      if (t.category) {
        const cat = cats.find((c) => c.kind === t.type && same(c.name, t.category!));
        if (!cat && !(dry && pendingCategories.some((c) => c.kind === t.type && same(c.name, t.category!)))) { fail(`categoria "${t.category}" (${t.type}) não existe`); continue; }
        categoryId = cat?.id ?? null;
      }
      if (isCard) invoiceMonth = invoiceMonthFor(t.date, account.closingDay ?? 1, account.dueDay ?? 10);
    }

    let centerId: string | null = null;
    if (t.center) {
      const center = centerList.find((c) => same(c.name, t.center!));
      if (!center) { fail(`centro de custo ou projeto "${t.center}" não existe`); continue; }
      centerId = center.id;
    }
    const monthKey = t.date.slice(0, 7);
    if (!closedCache.has(monthKey)) closedCache.set(monthKey, await closedMonthError(hid, t.date));
    const closed = closedCache.get(monthKey);
    if (closed) { fail(closed); continue; }

    const importHash = t.ref ? createHash("sha1").update(`api|${t.ref}`).digest("hex") : null;
    if (importHash) {
      const [dup] = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.householdId, hid), eq(transactions.importHash, importHash)));
      if (dup) { out.transactions.push({ index, status: "exists" }); continue; }
    }
    if (dry) { out.transactions.push({ index, status: "created" }); continue; }
    const error = await insertNewTransaction({
      householdId: hid, userId: userId, account, type: t.type, amount: t.amountCents, date: t.date,
      description: t.description, toAccountId, categoryId, invoiceMonth,
      paid: isCard ? true : t.paid, notes: t.notes?.trim() || null, paymentInfo: t.paymentInfo?.trim() || null,
      installments: t.installments, repeat: t.repeat, importHash, centerId, importBatchId: opts.importBatchId ?? null,
    });
    if (error) fail(error);
    else out.transactions.push({ index, status: "created" });
  }

  return out;
}
