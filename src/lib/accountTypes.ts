import type { AccountType } from "@/db/schema";

/** Contas de onde o dinheiro sai e entra no dia a dia. */
export const CASH_TYPES: AccountType[] = ["checking", "savings", "cash"];
export const isCashType = (type: AccountType) => CASH_TYPES.includes(type);

/** Vales e benefícios: verba para alimentação, combustível etc. Não é saldo, renda nem patrimônio. */
export const isBenefitType = (type: AccountType) => type === "benefit";

export type WealthGroup = "cash" | "invested" | "asset" | "debt" | "benefit";

/** Onde cada tipo de conta entra no patrimônio. Cartão e empréstimo são dívida. */
export function wealthGroup(type: AccountType): WealthGroup {
  if (type === "investment") return "invested";
  if (type === "asset") return "asset";
  if (type === "credit_card" || type === "loan") return "debt";
  if (type === "benefit") return "benefit";
  return "cash";
}

export type NetWorth = { cash: number; invested: number; assets: number; debts: number; total: number; net: number };

/**
 * Patrimônio líquido = o que se tem menos o que se deve.
 * Saldo negativo em conta (cheque especial) conta como dívida; cartão com crédito a favor conta como disponível.
 */
export function netWorth(list: { type: AccountType; balance: number }[]): NetWorth {
  const out = { cash: 0, invested: 0, assets: 0, debts: 0, total: 0, net: 0 };
  for (const a of list) {
    const group = wealthGroup(a.type);
    if (group === "benefit") continue;
    if (a.balance < 0) out.debts += -a.balance;
    else if (group === "invested") out.invested += a.balance;
    else if (group === "asset") out.assets += a.balance;
    else out.cash += a.balance;
  }
  out.total = out.cash + out.invested + out.assets;
  out.net = out.total - out.debts;
  return out;
}

/** Aplicação e resgate de investimento, pelo texto do extrato. */
export function investmentMove(normalizedDescription: string): "apply" | "redeem" | null {
  if (/^aplicacao\b/.test(normalizedDescription)) return "apply";
  if (/^resgate\b/.test(normalizedDescription)) return "redeem";
  return null;
}
