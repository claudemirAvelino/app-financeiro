"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { centers, dismissedInsights, households, monthClosings, scenarios, type ScenarioItem } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { activeClosing, closingSummary } from "@/lib/closing";
import { isISODate, isMonth, monthOf, todayISO } from "@/lib/dates";
import { isUUID } from "@/lib/guards";
import { parseMoney } from "@/lib/money";
import type { FormState } from "./auth";

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const int = (v: string, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

// ---------- Cenários (laboratório de decisões) ----------

export async function createScenario(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const name = str(fd, "name").slice(0, 60);
  if (!name) return { error: "Dê um nome para o cenário." };
  await db.insert(scenarios).values({ householdId: user.householdId, name, items: [] });
  revalidatePath("/planejamento/simulacoes");
  return { ok: true };
}

async function ownedScenario(householdId: string, id: string) {
  if (!isUUID(id)) return null;
  const [s] = await db.select().from(scenarios).where(and(eq(scenarios.id, id), eq(scenarios.householdId, householdId)));
  return s ?? null;
}

/** Monta um item de cenário a partir do formulário; devolve o item ou uma mensagem de erro. */
function parseItem(fd: FormData): ScenarioItem | string {
  const label = str(fd, "label").slice(0, 60);
  if (!label) return "Descreva o item.";
  const kind = str(fd, "kind");
  const start = str(fd, "start");
  if (!isMonth(start)) return "Informe o mês de início.";
  const amount = parseMoney(str(fd, "amount"));
  if (!amount || amount <= 0 || amount > 100_000_000_00) return "Informe um valor maior que zero.";
  const direction = str(fd, "direction") === "in" ? 1 : -1;
  if (kind === "once") return { kind, label, amount: direction * amount, month: start };
  if (kind === "monthly") {
    const raw = str(fd, "months");
    const months = raw ? int(raw, 1, 480) : null;
    if (raw && months === null) return "Quantidade de meses inválida.";
    return { kind, label, amount: direction * amount, start, months };
  }
  const n = int(str(fd, "n"), 1, 480);
  if (!n) return "Informe o número de parcelas.";
  if (kind === "installments") return { kind, label, total: amount, n, start };
  if (kind === "financing") {
    const down = str(fd, "down") ? parseMoney(str(fd, "down")) : 0;
    if (down === null || down < 0 || down > amount) return "Entrada inválida.";
    const rate = Number(str(fd, "rate").replace(",", "."));
    // Juros são obrigatórios num financiamento: nunca presumir que não há.
    if (!str(fd, "rate") || !Number.isFinite(rate) || rate < 0 || rate > 30) return "Informe a taxa de juros ao mês (use 0 se realmente não houver).";
    return { kind, label, principal: amount, down, rateBpsMonth: Math.round(rate * 100), n, start };
  }
  return "Tipo de item inválido.";
}

export async function addScenarioItem(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const s = await ownedScenario(user.householdId, str(fd, "scenarioId"));
  if (!s) return { error: "Cenário não encontrado." };
  if (s.items.length >= 30) return { error: "Máximo de 30 itens por cenário." };
  const item = parseItem(fd);
  if (typeof item === "string") return { error: item };
  await db.update(scenarios).set({ items: [...s.items, item] }).where(eq(scenarios.id, s.id));
  revalidatePath("/planejamento/simulacoes");
  return { ok: true };
}

export async function removeScenarioItem(id: string, index: number): Promise<void> {
  const user = await requireUser();
  const s = await ownedScenario(user.householdId, id);
  if (!s) return;
  await db.update(scenarios).set({ items: s.items.filter((_, i) => i !== index) }).where(eq(scenarios.id, s.id));
  revalidatePath("/planejamento/simulacoes");
}

export async function setScenarioActive(id: string, active: boolean): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.update(scenarios).set({ active }).where(and(eq(scenarios.id, id), eq(scenarios.householdId, user.householdId)));
  revalidatePath("/planejamento/simulacoes");
}

export async function deleteScenario(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(scenarios).where(and(eq(scenarios.id, id), eq(scenarios.householdId, user.householdId)));
  revalidatePath("/planejamento/simulacoes");
}

export async function saveWorkHours(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const raw = str(fd, "workHours");
  const hours = raw ? int(raw, 1, 744) : null;
  if (raw && hours === null) return { error: "Informe as horas trabalhadas por mês (1 a 744)." };
  await db.update(households).set({ workHours: hours }).where(eq(households.id, user.householdId));
  revalidatePath("/planejamento/simulacoes");
  return { ok: true };
}

// ---------- Alertas ----------

export async function dismissInsight(key: string): Promise<void> {
  const user = await requireUser();
  if (typeof key !== "string" || !key || key.length > 300) return;
  await db.insert(dismissedInsights).values({ householdId: user.householdId, key }).onConflictDoNothing();
  revalidatePath("/", "layout");
}

export async function restoreInsights(): Promise<void> {
  const user = await requireUser();
  await db.delete(dismissedInsights).where(eq(dismissedInsights.householdId, user.householdId));
  revalidatePath("/", "layout");
}

// ---------- Centros de custo e projetos ----------

export async function saveCenter(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = str(fd, "id");
  const name = str(fd, "name").slice(0, 60);
  if (!name) return { error: "Informe o nome." };
  const kind = str(fd, "kind") === "project" ? "project" : "center";
  const money = (key: string) => (str(fd, key) ? parseMoney(str(fd, key)) : null);
  const budget = money("budget");
  if (str(fd, "budget") && (budget === null || budget < 0)) return { error: "Orçamento inválido." };
  const startDate = str(fd, "startDate") || null;
  const endDate = str(fd, "endDate") || null;
  if ((startDate && !isISODate(startDate)) || (endDate && !isISODate(endDate))) return { error: "Data inválida." };
  if (startDate && endDate && endDate < startDate) return { error: "O fim não pode ser antes do início." };
  const progress = str(fd, "progress") ? int(str(fd, "progress"), 0, 100) : null;
  if (str(fd, "progress") && progress === null) return { error: "Execução deve ser de 0 a 100." };
  // Sociedade só existe em projeto, e só com o nome do sócio informado.
  const partnerName = kind === "project" ? str(fd, "partnerName").slice(0, 40) || null : null;
  const share = partnerName ? Number(str(fd, "partnerShare").replace(",", ".") || "50") : null;
  if (share !== null && !(share > 0 && share < 100)) return { error: "A parte do sócio deve ficar entre 0 e 100%." };
  const partnerPaid = partnerName ? money("partnerPaid") : null;
  if (partnerName && str(fd, "partnerPaid") && (partnerPaid === null || partnerPaid < 0)) return { error: "Valor pago pelo sócio inválido." };
  const salePrice = kind === "project" ? money("salePrice") : null;
  if (kind === "project" && str(fd, "salePrice") && (salePrice === null || salePrice < 0)) return { error: "Preço de venda inválido." };
  const soldOn = kind === "project" ? str(fd, "soldOn") || null : null;
  if (soldOn && (!isISODate(soldOn) || soldOn > todayISO())) return { error: "Data da venda inválida." };
  if (soldOn && !salePrice) return { error: "Informe o preço de venda." };
  const values = {
    salePrice: salePrice || null, soldOn,
    partnerName, partnerShareBps: share === null ? null : Math.round(share * 100), partnerPaid: partnerPaid || null,
    name, kind: kind as "center" | "project", budget: budget || null, startDate, endDate,
    progress: kind === "project" ? progress : null, notes: str(fd, "notes").slice(0, 2000) || null, done: fd.get("done") === "on",
  };
  if (id) {
    if (!isUUID(id)) return { error: "Registro inválido." };
    const [old] = await db.select().from(centers).where(and(eq(centers.id, id), eq(centers.householdId, user.householdId)));
    if (!old) return { error: "Registro não encontrado." };
    // Guarda o primeiro orçamento do projeto para medir o desvio depois de uma revisão.
    const initialBudget = old.initialBudget ?? (old.budget && values.budget && old.budget !== values.budget ? old.budget : null);
    await db.update(centers).set({ ...values, initialBudget }).where(eq(centers.id, id));
  } else {
    await db.insert(centers).values({ ...values, householdId: user.householdId });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Os lançamentos continuam existindo, só ficam sem centro. */
export async function deleteCenter(id: string): Promise<void> {
  const user = await requireUser();
  if (!isUUID(id)) return;
  await db.delete(centers).where(and(eq(centers.id, id), eq(centers.householdId, user.householdId)));
  revalidatePath("/", "layout");
}

// ---------- Fechamento mensal ----------

export async function closeMonth(month: string): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!isMonth(month)) return { error: "Mês inválido." };
  if (month >= monthOf(todayISO())) return { error: "Só dá para fechar um mês que já terminou." };
  if (await activeClosing(user.householdId, month)) return { error: "Este mês já está fechado." };
  const snapshot = await closingSummary(user.householdId, month);
  await db.insert(monthClosings).values({ householdId: user.householdId, month, snapshot, closedBy: user.name });
  revalidatePath("/planejamento/fechamento");
  return {};
}

export async function reopenMonth(month: string): Promise<void> {
  const user = await requireUser();
  if (!isMonth(month)) return;
  await db
    .update(monthClosings)
    .set({ reopenedAt: new Date(), reopenedBy: user.name })
    .where(and(eq(monthClosings.householdId, user.householdId), eq(monthClosings.month, month), isNull(monthClosings.reopenedAt)));
  revalidatePath("/planejamento/fechamento");
}
