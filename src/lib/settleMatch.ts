export const WINDOW_DAYS = 7;

type Planned = { amount: number; date: string; categoryId: string | null };
type Real = { id: string; amount: number; date: string; categoryId: string | null };

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/**
 * Escolhe, entre os lançamentos vindos do banco, o que quita uma conta prevista:
 * valor praticamente igual, ou mesma categoria com valor parecido (previsões variáveis, como salário).
 */
export function pickSettlement<T extends Real>(planned: Planned, candidates: T[]): T | null {
  const fits = candidates.filter((c) => {
    if (daysApart(c.date, planned.date) > WINDOW_DAYS) return false;
    const diff = Math.abs(c.amount - planned.amount) / planned.amount;
    if (diff <= 0.02) return true;
    return !!planned.categoryId && c.categoryId === planned.categoryId && diff <= 0.35;
  });
  fits.sort(
    (a, b) =>
      daysApart(a.date, planned.date) - daysApart(b.date, planned.date) ||
      Math.abs(a.amount - planned.amount) - Math.abs(b.amount - planned.amount),
  );
  return fits[0] ?? null;
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** O lançamento do banco é do pagador/recebedor indicado? (sem acento, maiúscula ou pontuação) */
export function matchesPattern(description: string, pattern: string | null): boolean {
  // Sem espaços dos dois lados: "AGRO PET SHOP" e "MP *AGROPETSHOPVI" são a mesma loja.
  const p = pattern ? norm(pattern).replace(/ /g, "") : "";
  return p.length >= 3 && norm(description).replace(/ /g, "").includes(p);
}

/**
 * Previsão que chega em partes (renda paga em vários Pix): quanto ainda falta do valor previsto do mês.
 * Diferença de até 1% (mínimo R$ 1,00) é arredondamento e encerra a previsão.
 */
export function remainingInParts(planned: number, received: number): number {
  const left = planned - received;
  return left <= Math.max(100, Math.round(planned * 0.01)) ? 0 : left;
}
