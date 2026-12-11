import "server-only";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts, apiKeys, categories, mcpGrants, mcpTransactionDrafts, users } from "@/db/schema";
import { invoiceMonthFor } from "@/lib/cards";
import { insertSimpleTransaction } from "@/lib/createTx";
import { isISODate } from "@/lib/dates";
import { ownedAccount, ownedCategory } from "@/lib/guards";
import { origin, resource, writeGrantScope, type McpAuth } from "@/lib/mcpAuth";

const drafts = mcpTransactionDrafts;
type Draft = typeof drafts.$inferSelect;
type Owner = Pick<McpAuth, "userId" | "householdId">;
type DraftReader = Pick<typeof db, "select">;

export const transactionDraftInput = z.object({
  reference: z.string().trim().min(1).max(100).describe("Referência única da intenção do usuário. Reuse a mesma em tentativas da mesma solicitação."),
  accountId: z.uuid().describe("ID da conta ou cartão retornado por finance_context."),
  categoryId: z.uuid().optional().describe("ID de categoria do mesmo tipo. Omitir se não informada."),
  type: z.enum(["income", "expense"]),
  amountCents: z.number().int().min(1).max(1_000_000_000),
  date: z.string().refine(isISODate).describe("Data do lançamento em AAAA-MM-DD."),
  description: z.string().trim().min(1).max(200),
  paid: z.boolean().describe("Confirme se é realizado ou pendente. O app trata compras no cartão como realizadas."),
}).strict();

export const approvalPath = (id: string) => `/api/mcp/approve/${id}`;

export function draftStatus(draft: Draft) {
  const status = draft.approvedAt ? "approved" : draft.expiresAt <= new Date() ? "expired" : "pending";
  return {
    id: draft.id, status,
    ...(status === "pending" && { approvalUrl: origin + approvalPath(draft.id), expiresAt: draft.expiresAt.toISOString() }),
    ...(draft.transactionId && { transactionId: draft.transactionId }),
  };
}

export async function prepareDraft(auth: McpAuth, input: z.infer<typeof transactionDraftInput>) {
  if (auth.grantedScope !== writeGrantScope) throw new Error("Sem permissão de escrita.");
  const [account, category] = await Promise.all([
    ownedAccount(auth.householdId, input.accountId),
    input.categoryId ? ownedCategory(auth.householdId, input.categoryId) : null,
  ]);
  if (!account || account.archived || (input.categoryId && category?.kind !== input.type)) {
    return { error: "Escolha uma conta ativa e, se houver, uma categoria do tipo correto." };
  }

  const payload = {
    accountId: account.id, categoryId: category?.id ?? null, type: input.type, amount: input.amountCents,
    date: input.date, description: input.description, paid: account.type === "credit_card" || input.paid,
  };
  const [created] = await db.insert(drafts).values({
    ...payload, grantId: auth.grantId, reference: input.reference, expiresAt: new Date(Date.now() + 15 * 60_000),
  }).onConflictDoNothing({ target: [drafts.grantId, drafts.reference] }).returning();
  if (created) return draftStatus(created);

  const [existing] = await db.select().from(drafts)
    .where(and(eq(drafts.grantId, auth.grantId), eq(drafts.reference, input.reference)));
  if (!existing || Object.entries(payload).some(([field, value]) => existing[field as keyof typeof payload] !== value)) {
    return { error: "Essa referência já foi usada para outro lançamento." };
  }
  return draftStatus(existing);
}

function selectDraft(reader: DraftReader, id: string, owner: Owner, grantId?: string) {
  return reader.select({ draft: drafts }).from(drafts)
    .innerJoin(mcpGrants, eq(mcpGrants.codeHash, drafts.grantId))
    .innerJoin(apiKeys, eq(apiKeys.id, mcpGrants.apiKeyId))
    .innerJoin(users, and(eq(users.id, apiKeys.userId), eq(users.householdId, apiKeys.householdId)))
    .where(and(
      eq(drafts.id, id), eq(apiKeys.householdId, owner.householdId), eq(apiKeys.userId, owner.userId),
      eq(mcpGrants.scope, writeGrantScope), eq(mcpGrants.resource, resource),
      gt(mcpGrants.refreshExpiresAt, new Date()),
      grantId ? eq(drafts.grantId, grantId) : undefined,
    ));
}

export async function getDraft(id: string, owner: Owner, grantId?: string) {
  const [row] = await selectDraft(db, id, owner, grantId);
  return row?.draft ?? null;
}

export async function approveDraft(id: string, owner: Owner) {
  return db.transaction(async tx => {
    // O bloqueio mantém a chave válida durante a gravação e serializa cliques repetidos.
    const [row] = await selectDraft(tx, id, owner).for("update", { of: [drafts, apiKeys, users] });
    if (!row) return { status: "missing" } as const;
    const draft = row.draft;
    if (draft.approvedAt) return { status: "approved" } as const;
    if (draft.expiresAt <= new Date()) return { status: "expired" } as const;

    const [account] = await tx.select().from(accounts).where(and(
      eq(accounts.id, draft.accountId), eq(accounts.householdId, owner.householdId), eq(accounts.archived, false),
    )).for("share");
    if (!account) return { status: "unavailable" } as const;
    if (draft.categoryId) {
      const [category] = await tx.select({ id: categories.id }).from(categories).where(and(
        eq(categories.id, draft.categoryId), eq(categories.householdId, owner.householdId), eq(categories.kind, draft.type),
      )).for("share");
      if (!category) return { status: "unavailable" } as const;
    }

    const card = account.type === "credit_card";
    const transactionId = await insertSimpleTransaction({
      ...owner, account, type: draft.type, amount: draft.amount, date: draft.date, description: draft.description,
      toAccountId: null, categoryId: draft.categoryId, notes: null, paymentInfo: null,
      invoiceMonth: card ? invoiceMonthFor(draft.date, account.closingDay ?? 1, account.dueDay ?? 10) : null,
      paid: card || draft.paid,
    }, tx);
    await tx.update(drafts).set({ approvedAt: new Date(), transactionId }).where(eq(drafts.id, draft.id));
    return { status: "approved" } as const;
  });
}
