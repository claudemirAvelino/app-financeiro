import { authenticateApi } from "@/lib/apiAuth";
import { netWorth } from "@/lib/accountTypes";
import { planning } from "@/lib/planningData";
import { getAccounts } from "@/lib/queries";

/** Sobra dos últimos meses, projeção, parcelamentos em andamento e patrimônio. Valores em centavos. */
export async function GET(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return Response.json({ error: "Chave de acesso inválida." }, { status: 401 });
  const [plan, accounts] = await Promise.all([planning(auth.householdId), getAccounts(auth.householdId)]);
  const active = accounts.filter((a) => !a.archived);
  return Response.json({
    ...plan,
    netWorth: netWorth(active),
    wealthAccounts: active
      .filter((a) => ["investment", "asset", "loan"].includes(a.type))
      .map((a) => ({ name: a.name, type: a.type, balanceCents: a.balance, rateLabel: a.rateLabel, endsOn: a.endsOn, installmentsLeft: a.installmentsLeft })),
  });
}
