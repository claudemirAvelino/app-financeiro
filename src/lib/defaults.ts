import type { CategoryKind } from "@/db/schema";

export const DEFAULT_CATEGORIES: { name: string; kind: CategoryKind; color: string }[] = [
  { name: "Moradia", kind: "expense", color: "#2563eb" },
  { name: "Mercado", kind: "expense", color: "#16a34a" },
  { name: "Alimentação fora", kind: "expense", color: "#ea580c" },
  { name: "Transporte", kind: "expense", color: "#9333ea" },
  { name: "Saúde", kind: "expense", color: "#dc2626" },
  { name: "Educação", kind: "expense", color: "#0891b2" },
  { name: "Lazer", kind: "expense", color: "#db2777" },
  { name: "Assinaturas", kind: "expense", color: "#ca8a04" },
  { name: "Compras", kind: "expense", color: "#4f46e5" },
  { name: "Contas da casa", kind: "expense", color: "#0d9488" },
  { name: "Impostos e taxas", kind: "expense", color: "#78716c" },
  { name: "Outros gastos", kind: "expense", color: "#64748b" },
  { name: "Salário", kind: "income", color: "#16a34a" },
  { name: "Renda extra", kind: "income", color: "#0891b2" },
  { name: "Rendimentos", kind: "income", color: "#ca8a04" },
  { name: "Outras receitas", kind: "income", color: "#64748b" },
];

export const CATEGORY_COLORS = [
  "#2563eb", "#16a34a", "#ea580c", "#9333ea", "#dc2626", "#0891b2",
  "#db2777", "#ca8a04", "#4f46e5", "#0d9488", "#78716c", "#64748b",
];

export const ACCOUNT_TYPE_LABEL = {
  checking: "Conta corrente",
  savings: "Poupança",
  cash: "Dinheiro",
  credit_card: "Cartão de crédito",
  investment: "Investimento",
  asset: "Bem (imóvel, veículo…)",
  loan: "Empréstimo / financiamento",
  benefit: "Vale / benefício",
} as const;

export const FREQUENCY_LABEL = {
  weekly: "Toda semana",
  monthly: "Todo mês",
  quarterly: "A cada 3 meses",
  semiannual: "A cada 6 meses",
  yearly: "Todo ano",
} as const;
