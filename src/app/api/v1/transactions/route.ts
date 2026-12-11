import { authenticateApi } from "@/lib/apiAuth";
import { isISODate } from "@/lib/dates";
import { isUUID } from "@/lib/guards";
import { listTransactions } from "@/lib/queries";

/** Lançamentos da família (somente leitura), com filtros opcionais `from`, `to` (AAAA-MM-DD) e `accountId`. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return Response.json({ error: "Chave de acesso inválida." }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const from = q.get("from");
  const to = q.get("to");
  const accountId = q.get("accountId");
  if ((from && !isISODate(from)) || (to && !isISODate(to)) || (accountId && !isUUID(accountId))) {
    return Response.json({ error: "Filtro inválido." }, { status: 400 });
  }
  const rows = await listTransactions(auth.householdId, {
    from: from ?? undefined,
    to: to ?? undefined,
    accountId: accountId ?? undefined,
  });
  return Response.json({
    transactions: rows.slice(0, 2000).map((t) => ({
      id: t.id, type: t.type, amountCents: t.amount, date: t.date, description: t.description,
      account: t.accountName, toAccount: t.toAccountName, category: t.categoryName,
      paid: t.paid, invoiceMonth: t.invoiceMonth,
    })),
    truncated: rows.length > 2000,
  });
}
