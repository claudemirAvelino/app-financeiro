import { authenticateApi, denied } from "@/lib/apiAuth";
import { getAccounts, getCategories, getCenters, getRecurrences } from "@/lib/queries";
import { todayISO } from "@/lib/dates";

/** Contas, categorias e contas fixas existentes, para quem vai cadastrar dados pela API. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return denied(request);
  const [accounts, categories, recurrences, centers] = await Promise.all([
    getAccounts(auth.householdId),
    getCategories(auth.householdId),
    getRecurrences(auth.householdId),
    getCenters(auth.householdId),
  ]);
  return Response.json({
    today: todayISO(),
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, type: a.type, balanceCents: a.balance, archived: a.archived,
      closingDay: a.closingDay, dueDay: a.dueDay,
    })),
    categories: categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    centers: centers.filter((c) => !c.done).map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    recurrences: recurrences.map((r) => ({
      id: r.id, description: r.description, type: r.type, amountCents: r.amount, frequency: r.frequency,
      account: r.accountName, category: r.categoryName, paymentInfo: r.paymentInfo,
    })),
  });
}
