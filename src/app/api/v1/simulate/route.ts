import { freeBalanceData } from "@/lib/overview";
import { z } from "zod";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { isMonth } from "@/lib/dates";
import { planning } from "@/lib/planningData";
import { compareScenario, financingCost } from "@/lib/scenarios";

const month = z.string().refine(isMonth, "mês inválido (use AAAA-MM)");
const cents = z.number().int().positive().max(100_000_000_00);
const label = z.string().trim().min(1).max(60).default("Simulação");
const item = z.discriminatedUnion("kind", [
  // amountCents com sinal: positivo entra, negativo sai.
  z.object({ kind: z.literal("monthly"), label, amountCents: z.number().int(), start: month, months: z.number().int().min(1).max(480).nullable().default(null) }),
  z.object({ kind: z.literal("once"), label, amountCents: z.number().int(), month }),
  z.object({ kind: z.literal("installments"), label, totalCents: cents, n: z.number().int().min(1).max(480), start: month }),
  z.object({ kind: z.literal("financing"), label, principalCents: cents, downCents: z.number().int().nonnegative().default(0), ratePercentMonth: z.number().min(0).max(30), n: z.number().int().min(1).max(480), start: month }),
]);
const bodySchema = z.object({ items: z.array(item).min(1).max(30), horizon: z.union([z.literal(12), z.literal(24), z.literal(36)]).default(24) });

/** Simula compras, financiamentos e mudanças de renda sobre a projeção. Não grava nada. */
export async function POST(request: Request) {
  const auth = await authenticateApi(request);
  if (!auth) return denied(request);
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    const i = body.error.issues[0];
    return Response.json({ error: `${i.path.join(".") || "corpo"}: ${i.message}` }, { status: 400 });
  }
  const [plan, free] = await Promise.all([planning(auth.householdId, { horizon: body.data.horizon }), freeBalanceData(auth.householdId)]);
  const startBalance = free.endOfMonth;
  const items = body.data.items.map((i) =>
    i.kind === "monthly" ? { kind: i.kind, label: i.label, amount: i.amountCents, start: i.start, months: i.months }
    : i.kind === "once" ? { kind: i.kind, label: i.label, amount: i.amountCents, month: i.month }
    : i.kind === "installments" ? { kind: i.kind, label: i.label, total: i.totalCents, n: i.n, start: i.start }
    : { kind: i.kind, label: i.label, principal: i.principalCents, down: i.downCents, rateBpsMonth: Math.round(i.ratePercentMonth * 100), n: i.n, start: i.start },
  );
  const cmp = compareScenario(plan.projection.months.map((m) => ({ month: m.month, result: m.result, income: m.income })), items, startBalance);
  return Response.json({
    persisted: false,
    startBalanceCents: startBalance,
    totalImpactCents: cmp.totalImpact,
    minBalance: { base: cmp.minBase, simulated: cmp.minSimulated },
    firstDeficitMonth: { base: cmp.baseFirstDeficit, simulated: cmp.firstDeficit },
    financing: items.flatMap((i) => i.kind === "financing" ? [{ label: i.label, ...financingCost(Math.max(0, i.principal - i.down), i.rateBpsMonth, i.n) }] : []),
    months: cmp.months,
    assumptions: plan.projection.assumptions,
  });
}
