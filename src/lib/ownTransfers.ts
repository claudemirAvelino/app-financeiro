import { normalizeDescription } from "./import";

export type Movement = {
  id: string;
  accountId: string;
  type: "income" | "expense";
  amount: number;
  date: string;
  description: string;
};

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/**
 * Acha movimentações entre contas da própria família: uma saída e uma entrada de mesmo valor,
 * no mesmo dia ou no seguinte. Em contas diferentes vira transferência; na mesma conta é
 * movimentação interna (reserva, investimento, estorno) e não conta como receita nem despesa.
 * Para valor redondo entre contas diferentes, exige o nome de alguém da família em um dos lados.
 */
export function pairOwnTransfers(rows: Movement[], names: string[]) {
  const owners = names.map((n) => normalizeDescription(n).split(" ").filter((w) => w.length > 1)).filter((w) => w.length);
  const mentionsOwner = (d: string) => {
    const nd = normalizeDescription(d);
    return owners.some((words) => words.every((w) => nd.includes(w)));
  };
  const outs = rows.filter((r) => r.type === "expense");
  const used = new Set<string>();
  const between: { expenseId: string; incomeId: string; toAccountId: string }[] = [];
  const internal: string[] = [];
  const incomes = rows.filter((r) => r.type === "income").sort((a, b) => a.date.localeCompare(b.date));
  // Primeiro a mesma conta no mesmo dia; depois contas diferentes.
  for (const inc of incomes) {
    const out = outs.find((o) => !used.has(o.id) && o.accountId === inc.accountId && o.amount === inc.amount && o.date === inc.date);
    if (!out) continue;
    used.add(out.id).add(inc.id);
    internal.push(out.id, inc.id);
  }
  for (const inc of incomes) {
    if (used.has(inc.id)) continue;
    const out = outs
      .filter(
        (o) =>
          !used.has(o.id) &&
          o.accountId !== inc.accountId &&
          o.amount === inc.amount &&
          daysApart(o.date, inc.date) <= 1 &&
          (inc.amount % 5000 !== 0 || mentionsOwner(o.description) || mentionsOwner(inc.description)),
      )
      .sort((a, b) => daysApart(a.date, inc.date) - daysApart(b.date, inc.date))[0];
    if (!out) continue;
    used.add(out.id).add(inc.id);
    between.push({ expenseId: out.id, incomeId: inc.id, toAccountId: inc.accountId });
  }
  return { between, internal };
}
