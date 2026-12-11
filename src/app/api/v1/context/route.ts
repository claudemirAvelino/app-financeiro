import { authenticateApi } from "@/lib/apiAuth";
import { getAccounts, getCategories, getRecurrences } from "@/lib/queries";
import { todayISO } from "@/lib/dates";

/** Contas, categorias e contas fixas existentes, para quem vai cadastrar dados pela API. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return Response.json({ error: "Chave de acesso inválida." }, { status: 401 });
  const [accounts, categories, recurrences] = await Promise.all([
    getAccounts(auth.householdId),
    getCategories(auth.householdId),
    getRecurrences(auth.householdId),
  ]);
  return Response.json({
    today: todayISO(),
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, type: a.type, balanceCents: a.balance, archived: a.archived,
      closingDay: a.closingDay, dueDay: a.dueDay,
    })),
    categories: categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    recurrences: recurrences.map((r) => ({
      id: r.id, description: r.description, type: r.type, amountCents: r.amount, frequency: r.frequency,
      account: r.accountName, category: r.categoryName, paymentInfo: r.paymentInfo,
    })),
  });
}
