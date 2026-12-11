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

