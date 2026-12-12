import "server-only";

// Cliente mínimo da API do Pluggy (https://api.pluggy.ai), só com o que o app usa.
// Os formatos seguem o SDK oficial `pluggy-sdk`.

export type PluggyItem = {
  id: string;
  connector: { id: number; name: string };
  status: string;
  executionStatus: string;
  lastUpdatedAt: string | null;
  clientUserId: string | null;
  error: { message?: string } | null;
};

export type PluggyAccount = {
  id: string;
  itemId: string;
  type: "BANK" | "CREDIT";
  subtype: "SAVINGS_ACCOUNT" | "CHECKING_ACCOUNT" | "CREDIT_CARD";
  number: string | null;
  balance: number;
  name: string;
  marketingName: string | null;
  currencyCode: string;
  creditData: {
    balanceCloseDate: string | null;
    balanceDueDate: string | null;
    creditLimit: number | null;
    availableCreditLimit?: number | null;
    minimumPayment?: number | null;
  } | null;
};

export type PluggyTransaction = {
  id: string;
  accountId: string;
  date: string;
  description: string;
  type: "DEBIT" | "CREDIT";
  amount: number;
  amountInAccountCurrency: number | null;
  currencyCode: string;
  status?: "PENDING" | "POSTED";
  creditCardMetadata: { installmentNumber?: number; totalInstallments?: number; billId?: string | null } | null;
};

type Page<T> = { results: T[]; page: number; totalPages: number };

export class PluggyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function pluggyConfigured(): boolean {
  return Boolean(process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET);
}

const baseUrl = () => (process.env.PLUGGY_API_URL || "https://api.pluggy.ai").replace(/\/+$/, "");

// A chave de API do Pluggy vale 2 horas; guardamos por 90 minutos enquanto a função estiver viva.
let cached: { key: string; until: number } | null = null;

async function apiKey(): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.key;
  const res = await fetch(`${baseUrl()}/auth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientId: process.env.PLUGGY_CLIENT_ID, clientSecret: process.env.PLUGGY_CLIENT_SECRET }),
    cache: "no-store",
  });
  if (!res.ok) throw new PluggyError("O Pluggy recusou as credenciais (confira PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET).", res.status);
  const body = (await res.json()) as { apiKey: string };
  cached = { key: body.apiKey, until: Date.now() + 90 * 60 * 1000 };
  return body.apiKey;
}

async function request<T>(method: string, path: string, opts: { query?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
  const url = new URL(`${baseUrl()}/${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method,
    headers: { "X-API-KEY": await apiKey(), "content-type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) cached = null;
  if (!res.ok) {
    let message = `Erro ${res.status} no Pluggy`;
    try {
      const b = (await res.json()) as { message?: string };
      if (b.message) message = `Pluggy: ${b.message}`;
    } catch {}
    throw new PluggyError(message, res.status);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const id = (s: string) => encodeURIComponent(s);

export async function createConnectToken(clientUserId: string, itemId?: string): Promise<string> {
  const r = await request<{ accessToken: string }>("POST", "connect_token", {
    // Sem `avoidDuplicates`: pelo MeuPluggy cada banco é uma conexão separada com o mesmo login,
    // e essa opção barrava o segundo banco.
    body: { itemId, options: { clientUserId } },
  });
  return r.accessToken;
}

export const fetchItem = (itemId: string) => request<PluggyItem>("GET", `items/${id(itemId)}`);

/** Pede ao Pluggy para buscar dados novos no banco (a coleta roda em segundo plano). */
export const refreshItem = (itemId: string) => request<PluggyItem>("PATCH", `items/${id(itemId)}`, { body: {} });

export const deleteItem = (itemId: string) => request<void>("DELETE", `items/${id(itemId)}`);

export async function fetchAccounts(itemId: string): Promise<PluggyAccount[]> {
  return (await request<Page<PluggyAccount>>("GET", "accounts", { query: { itemId } })).results;
}

export async function fetchTransactions(
  accountId: string,
  filter: { dateFrom?: string; createdAtFrom?: string },
): Promise<PluggyTransaction[]> {
  // v2: paginação por cursor; `next` é o link da página seguinte e traz o cursor em `after`.
  const all: PluggyTransaction[] = [];
  let after: string | undefined;
  for (let page = 0; page < 200; page++) {
    const r = await request<{ results: PluggyTransaction[]; next: string | null }>("GET", "v2/transactions", {
      query: { accountId, ...filter, after },
    });
    all.push(...r.results);
    const cursor = r.next ? new URL(r.next, baseUrl()).searchParams.get("after") : null;
    if (!cursor || r.results.length === 0) break;
    after = cursor;
  }
  return all;
}

export type PluggyBill = { id: string; dueDate: string; billClosingDate: string | null; totalAmount: number };

/** Faturas fechadas do cartão. Nem todo banco informa; nesse caso devolve lista vazia. */
export async function fetchBills(accountId: string): Promise<PluggyBill[]> {
  try {
    return (await request<Page<PluggyBill>>("GET", "bills", { query: { accountId, pageSize: 100 } })).results ?? [];
  } catch {
    return [];
  }
}

export type PluggyLoan = {
  id: string;
  productName: string;
  kind: string;
  contractAmount: number | null;
  contractDate: string | null;
  dueDate: string | null;
  firstInstallmentDueDate: string | null;
  amortizationScheduled: string | null;
  CET: number | null;
  interestRates: { preFixedRate: number | null; postFixedRate: number | null; taxPeriodicity: string | null; referentialRateIndexerType: string | null }[] | null;
  installments: {
    totalNumberOfInstallments: number | null;
    contractRemainingNumber: number | null;
    paidInstallments: number | null;
    dueInstallments: number | null;
    pastDueInstallments: number | null;
    typeContractRemaining?: string | null;
  } | null;
  payments: { contractOutstandingBalance: number | null; releases: { paidDate: string | null; paidAmount: number | null }[] | null } | null;
};

/** Empréstimos e financiamentos do item. Nem todo banco informa; nesse caso devolve lista vazia. */
export async function fetchLoans(itemId: string): Promise<PluggyLoan[]> {
  try {
    return (await request<Page<PluggyLoan>>("GET", "loans", { query: { itemId, pageSize: 100 } })).results ?? [];
  } catch {
    return [];
  }
}

export type PluggyInvestment = {
  id: string;
  name: string;
  type: string;
  subtype: string | null;
  balance: number;
  amount: number | null;
  amountProfit: number | null;
  amountOriginal: number | null;
  date: string | null;
  dueDate: string | null;
  rate: number | null;
  rateType: string | null;
  status: string | null;
};

/** Investimentos do item (caixinhas, CDB, fundos…). Nem todo banco informa; nesse caso devolve lista vazia. */
export async function fetchInvestments(itemId: string): Promise<PluggyInvestment[]> {
  try {
    return (await request<Page<PluggyInvestment>>("GET", "investments", { query: { itemId, pageSize: 100 } })).results ?? [];
  } catch {
    return [];
  }
}
