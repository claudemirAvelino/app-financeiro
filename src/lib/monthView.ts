import type { AccountType, Frequency } from "@/db/schema";
import { addMonthsToMonth, daysInMonth, monthOf } from "./dates";
import { invoiceDueDate, invoiceLeft } from "./cards";
import { normalizeDescription } from "./import";
import { parseInstallment } from "./planning";
import { matchesPattern } from "./settleMatch";

// Painel "Seu mês" da tela inicial: saldo de agora, renda, custo do mês (com o cartão pago um mês
// depois), custo fixo mensal, parcelas e o saldo previsto para o fim do mês. Tudo em centavos.

export type MVTx = {
  id: string;
  accountId: string;
  accountName: string;
  accountType: AccountType;
  type: "income" | "expense";
  amount: number;
  date: string;
  description: string;
  paid: boolean;
  fixed: boolean;
  recurrenceId: string | null;
  invoiceMonth: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
};

export type MVRecurrence = {
  type: "income" | "expense";
  amount: number;
  frequency: Frequency;
  description: string;
  accountId: string;
  accountType: AccountType;
  /** Texto do extrato que identifica o pagamento (conta fixa com baixa pelo extrato). */
  matchPattern?: string | null;
};

export type MVInput = {
  today: string;
  /** Contas do dia a dia (corrente, poupança, dinheiro), já com saldo. */
  cashAccounts: { id: string; name: string; balance: number }[];
  /** Soma das aplicações (fica à parte do saldo do dia a dia). */
  invested: number;
  /** Receitas e despesas (sem transferências) dos 4 meses anteriores e do mês atual, em qualquer conta. */
  txs: MVTx[];
  cards: { id: string; name: string; dueDay: number | null }[];
  invoices: { cardId: string; month: string; total: number; paid: number }[];
  recurrences: MVRecurrence[];
  /** Empréstimos e financiamentos (saldo negativo = quanto falta). */
  loans: { name: string; balance: number; installmentsLeft: number | null }[];
};

export type FixedItem = {
  label: string;
  amount: number;
  where: "conta" | "cartão";
  kind: "loan" | "bill" | "subscription";
  /** cadastrado = conta fixa cadastrada; marcado = lançamento marcado como custo fixo; histórico = se repete todo mês. */
  source: "cadastrado" | "marcado" | "histórico";
};

export type ExpectedBill = { label: string; amount: number; date: string };

const MONTHLY_FACTOR: Record<Frequency, number> = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12 };
const LOAN_RE = /presta|parcela|emprest|financ|consorc/;
const isCash = (t: AccountType) => t === "checking" || t === "savings" || t === "cash";
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= Math.max(a, b) * tol;

// Como o banco descreve o meio de pagamento; o mesmo boleto chega ora por um, ora por outro.
const PAYMENT_PREFIX = /^(transferencia enviada( pelo pix)?|pagamento com( qr)? pix|pagamento de boleto|pix enviado|pagamento)\b/;

/**
 * Assinatura de um gasto para achar o mesmo pagamento em meses diferentes: quem recebe, sem o meio
 * de pagamento, números e datas ("Transferência enviada|TELEFONICA BRASIL" = "Pix|TELEFONICA BRASIL S.A.").
 */
export function signature(description: string): string {
  const words = normalizeDescription(description.replace(/\|/g, " "))
    .replace(PAYMENT_PREFIX, " ")
    .replace(/[^a-z ]+/g, " ")
    .split(" ")
    .filter(Boolean);
  // O banco corta descrições longas ("UNIFIQUE TELECOMUNI"): da segunda palavra basta o começo.
  return [words[0], words[1]?.slice(0, 2)].filter(Boolean).join(" ");
}

function shortLabel(description: string): string {
  const [head, rest] = description.split("|");
  const clean = (rest ? `${head.replace(/transfer[êe]ncia enviada( pelo pix)?/i, "Pix").trim()} ${rest}` : head).trim();
  return clean.length > 42 ? `${clean.slice(0, 40)}…` : clean;
}

/**
 * Gastos em conta que se repetem: aparecem em pelo menos 3 dos 4 meses anteriores com valor
 * praticamente igual (até 10% de diferença). Pega financiamento, seguro, internet e telefone
 * mesmo sem estarem cadastrados como conta fixa. Valores que variam muito (Pix para pessoas,
 * saques) ficam de fora.
 */
export function detectRecurring(txs: MVTx[], month: string): { sig: string; label: string; amount: number; day: number; accountId: string }[] {
  const prev = [1, 2, 3, 4].map((n) => addMonthsToMonth(month, -n));
  const groups = new Map<string, { months: Map<string, number>; last: MVTx }>();
  for (const t of txs) {
    if (t.type !== "expense" || !isCash(t.accountType) || t.recurrenceId || t.fixed || !t.paid) continue;
    const m = monthOf(t.date);
    if (!prev.includes(m)) continue;
    const key = `${t.accountId}|${signature(t.description)}`;
    const g = groups.get(key) ?? { months: new Map<string, number>(), last: t };
    groups.set(key, g);
    g.months.set(m, (g.months.get(m) ?? 0) + t.amount);
    if (t.date > g.last.date) g.last = t;
  }
  const out = [];
  for (const [key, g] of groups) {
    if (g.months.size < 3) continue;
    const values = [...g.months.values()].sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    if (median < 1000 || !values.every((v) => near(v, median, 0.1))) continue;
    const lastMonth = monthOf(g.last.date);
    out.push({
      sig: key.split("|").slice(1).join("|"),
      label: shortLabel(g.last.description),
      amount: g.months.get(lastMonth) ?? median,
      day: Number(g.last.date.slice(8, 10)),
      accountId: g.last.accountId,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

export function buildMonthView(i: MVInput) {
  const month = monthOf(i.today);
  const inMonth = (t: MVTx) => monthOf(t.date) === month;
  const cash = i.cashAccounts.reduce((s, a) => s + a.balance, 0);

  // ---- Renda
  const fixedIncome = i.recurrences
    // Crédito de vale não é renda: é verba que já tem destino (alimentação, combustível).
    .filter((r) => r.type === "income" && r.accountType !== "benefit")
    .map((r) => ({ label: r.description, amount: Math.round(r.amount * MONTHLY_FACTOR[r.frequency]) }));
  const monthIncome = i.txs.filter((t) => t.type === "income" && inMonth(t) && isCash(t.accountType));
  const received = monthIncome.filter((t) => t.paid).reduce((s, t) => s + t.amount, 0);
  const toReceiveList = monthIncome.filter((t) => !t.paid).sort((a, b) => a.date.localeCompare(b.date));
  const toReceive = toReceiveList.reduce((s, t) => s + t.amount, 0);

  // ---- Custo fixo mensal
  const fixed: FixedItem[] = [];
  for (const r of i.recurrences.filter((x) => x.type === "expense")) {
    fixed.push({
      label: r.description, amount: Math.round(r.amount * MONTHLY_FACTOR[r.frequency]),
      where: r.accountType === "credit_card" ? "cartão" : "conta",
      kind: LOAN_RE.test(normalizeDescription(r.description)) ? "loan" : "bill", source: "cadastrado",
    });
  }
  // Cartão: os custos fixos da fatura que vence neste mês (compras do mês passado, já fechada).
  for (const t of i.txs) {
    if (t.type !== "expense" || !t.fixed || t.recurrenceId || t.accountType !== "credit_card" || t.invoiceMonth !== month) continue;
    fixed.push({ label: `${shortLabel(t.description)} · ${t.accountName}`, amount: t.amount, where: "cartão", kind: "subscription", source: "marcado" });
  }
  // Conta: lançamentos marcados como custo fixo, pelo mês mais recente em que aparecem.
  const markedCash = new Map<string, MVTx[]>();
  for (const t of i.txs) {
    if (t.type !== "expense" || !t.fixed || t.recurrenceId || !isCash(t.accountType)) continue;
    const key = `${t.accountId}|${signature(t.description)}`;
    markedCash.set(key, [...(markedCash.get(key) ?? []), t]);
  }
  const markedSigs = new Set<string>();
  for (const [key, list] of markedCash) {
    markedSigs.add(key);
    const last = list.reduce((a, b) => (b.date > a.date ? b : a));
    const lastM = monthOf(last.date);
    const amount = list.filter((t) => monthOf(t.date) === lastM).reduce((s, t) => s + t.amount, 0);
    fixed.push({
      label: shortLabel(last.description), amount, where: "conta",
      kind: LOAN_RE.test(normalizeDescription(last.description)) ? "loan" : "bill", source: "marcado",
    });
  }
  const recExpenses = i.recurrences.filter((r) => r.type === "expense");
  const detected = detectRecurring(i.txs, month).filter(
    (d) =>
      !markedSigs.has(`${d.accountId}|${d.sig}`) &&
      // Já coberto por uma conta fixa cadastrada na mesma conta com valor parecido (ex.: parcela do empréstimo).
      !recExpenses.some((r) => r.accountId === d.accountId && near(r.amount, d.amount, 0.03)) &&
      // ...ou identificado pelo texto do extrato (ex.: internet que mudou de preço).
      !recExpenses.some((r) => matchesPattern(d.label, r.matchPattern ?? null)),
  );
  for (const d of detected) {
    fixed.push({ label: d.label, amount: d.amount, where: "conta", kind: LOAN_RE.test(normalizeDescription(d.label)) ? "loan" : "bill", source: "histórico" });
  }
  fixed.sort((a, b) => b.amount - a.amount);
  const fixedTotal = fixed.reduce((s, f) => s + f.amount, 0);

  // ---- Custo do mês: o que sai das contas neste mês. Cartão entra pela fatura que vence no mês.
  const invoices = i.cards
    .map((c) => {
      const inv = i.invoices.find((x) => x.cardId === c.id && x.month === month);
      const total = Math.max(0, inv?.total ?? 0);
      const left = invoiceLeft(total, inv?.paid ?? 0);
      return { card: c.name, dueDate: invoiceDueDate(month, c.dueDay ?? 10), total, paid: total - left, left };
    })
    .filter((x) => x.total > 0);
  const cashExpenses = i.txs.filter((t) => t.type === "expense" && inMonth(t) && isCash(t.accountType));
  const cashPaid = cashExpenses.filter((t) => t.paid).reduce((s, t) => s + t.amount, 0);
  const pendingBills = cashExpenses.filter((t) => !t.paid).sort((a, b) => a.date.localeCompare(b.date));
  const cashPending = pendingBills.reduce((s, t) => s + t.amount, 0);
  // Custos fixos que se repetem todo mês e ainda não caíram neste mês: entram como previstos.
  const seenThisMonth = new Set(cashExpenses.map((t) => `${t.accountId}|${signature(t.description)}`));
  const [y, m] = month.split("-").map(Number);
  const expected: ExpectedBill[] = detected
    .filter((d) => !seenThisMonth.has(`${d.accountId}|${d.sig}`))
    .map((d) => ({ label: d.label, amount: d.amount, date: `${month}-${String(Math.min(d.day, daysInMonth(y, m))).padStart(2, "0")}` }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const expectedTotal = expected.reduce((s, e) => s + e.amount, 0);
  const invTotal = invoices.reduce((s, x) => s + x.total, 0);
  const invPaid = invoices.reduce((s, x) => s + x.paid, 0);
  const costTotal = invTotal + cashPaid + cashPending + expectedTotal;
  const costPaid = invPaid + cashPaid;
  const costLeft = costTotal - costPaid;

  // ---- Parcelas: as do cartão que caem na fatura deste mês e as de empréstimos/financiamentos.
  const cardInstallments = i.txs
    .filter((t) => t.type === "expense" && t.accountType === "credit_card" && t.invoiceMonth === month && !t.fixed && !t.recurrenceId)
    .map((t) => ({ t, p: parseInstallment(t) }))
    .filter((x): x is { t: MVTx; p: NonNullable<ReturnType<typeof parseInstallment>> } => x.p !== null)
    .map(({ t, p }) => ({ label: shortLabel(p.base || t.description), card: t.accountName, amount: t.amount, n: p.n, m: p.m }))
    .sort((a, b) => b.amount - a.amount);
  const cardInstTotal = cardInstallments.reduce((s, x) => s + x.amount, 0);
  // Quanto ainda falta dos parcelamentos do cartão depois da fatura deste mês. Para cada compra, a parcela
  // mais próxima (desta fatura em diante) diz quantas faltam, mesmo as que o banco ainda não informou.
  // O banco descreve a mesma compra de jeitos diferentes nas faturas futuras ("MERCADOLIVRE*MERC") e a
  // primeira parcela leva os centavos do arredondamento: junta pelo começo do nome e valor quase igual.
  type Purchase = { n: number; m: number; amount: number; invoiceMonth: string; seen: Set<number> };
  const buckets = new Map<string, Purchase[]>();
  const upcoming = i.txs
    .filter((t) => t.type === "expense" && t.accountType === "credit_card" && !t.fixed && !t.recurrenceId && !!t.invoiceMonth && t.invoiceMonth >= month)
    .sort((a, b) => a.invoiceMonth!.localeCompare(b.invoiceMonth!));
  for (const t of upcoming) {
    const p = parseInstallment(t);
    if (!p) continue;
    const key = `${t.accountId}|${p.m}|${normalizeDescription(p.base).replace(/[^a-z]/g, "").slice(0, 8)}`;
    const list = buckets.get(key) ?? [];
    buckets.set(key, list);
    const g = list.find((x) => Math.abs(x.amount - t.amount) <= p.m && !x.seen.has(p.n));
    if (!g) list.push({ n: p.n, m: p.m, amount: t.amount, invoiceMonth: t.invoiceMonth!, seen: new Set([p.n]) });
    else {
      g.seen.add(p.n);
      if (p.n < g.n) Object.assign(g, { n: p.n, invoiceMonth: t.invoiceMonth! });
    }
  }
  const cardAfter = [...buckets.values()].flat().reduce((s, x) => s + x.amount * (x.m - x.n + (x.invoiceMonth === month ? 0 : 1)), 0);
  const loanItems = fixed.filter((f) => f.kind === "loan");
  const loanInstTotal = loanItems.reduce((s, f) => s + f.amount, 0);
  const loanDebt = i.loans.reduce((s, l) => s + Math.max(0, -l.balance), 0);

  return {
    month,
    balance: { cash, invested: i.invested, accounts: [...i.cashAccounts].sort((a, b) => b.balance - a.balance) },
    income: { fixed: fixedIncome, fixedTotal: fixedIncome.reduce((s, x) => s + x.amount, 0), received, toReceive, toReceiveList },
    cost: {
      invoices, invTotal, invPaid, cashPaid, pendingBills, cashPending, expected, expectedTotal,
      total: costTotal, paid: costPaid, left: costLeft,
    },
    fixed: { items: fixed, total: fixedTotal, detected: detected.length },
    installments: {
      card: cardInstallments, cardTotal: cardInstTotal, cardAfter,
      loans: loanItems, loanTotal: loanInstTotal, loanAccounts: i.loans, loanDebt,
      total: cardInstTotal + loanInstTotal,
    },
    /** Saldo de agora + o que falta receber no mês − o que falta pagar no mês. */
    forecast: cash + toReceive - costLeft,
  };
}

export type MonthView = ReturnType<typeof buildMonthView>;
