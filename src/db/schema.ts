import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Valores monetários são sempre inteiros em centavos.

export const households = pgTable("households", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  inviteCode: text("invite_code").notNull().unique(),
  // Horas trabalhadas por mês, para mostrar quanto uma compra custa em horas de trabalho.
  workHours: integer("work_hours"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 do token do cookie
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
});

// Conexões com bancos via Open Finance (Pluggy). Cada conexão é um "item" no Pluggy.
export const bankConnections = pgTable(
  "bank_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull().unique(),
    connectorName: text("connector_name").notNull(),
    status: text("status").notNull().default("UPDATING"),
    lastSyncAt: timestamp("last_sync_at"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("bank_connections_household_idx").on(t.householdId)],
);

// investment = aplicações; asset = bens (imóvel, veículo); loan = empréstimo/financiamento (saldo negativo).
// "benefit" = vale (refeição, alimentação, combustível): não é dinheiro em conta, é verba para gastos do dia a dia.
export type AccountType = "checking" | "savings" | "cash" | "credit_card" | "investment" | "asset" | "loan" | "benefit";

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").$type<AccountType>().notNull(),
    initialBalance: integer("initial_balance").notNull().default(0),
    closingDay: integer("closing_day"),
    dueDay: integer("due_day"),
    creditLimit: integer("credit_limit"),
    archived: boolean("archived").notNull().default(false),
    // Conta vinda do Open Finance (Pluggy): id da conta lá e a conexão de origem.
    pluggyAccountId: text("pluggy_account_id").unique(),
    connectionId: uuid("connection_id").references(() => bankConnections.id, { onDelete: "set null" }),
    // Investimento e dívida: taxa informada pelo banco (texto pronto para exibir), custo anual em
    // centésimos de ponto percentual (CET), data final do contrato e parcelas que faltam.
    rateLabel: text("rate_label"),
    rateBps: integer("rate_bps"),
    endsOn: date("ends_on"),
    installmentsLeft: integer("installments_left"),
    // Inventário de bens: quanto custou, quando foi comprado, até quando vale a garantia,
    // data da última estimativa de valor e anotações (nota fiscal, manutenção).
    purchaseValue: integer("purchase_value"),
    purchasedOn: date("purchased_on"),
    warrantyUntil: date("warranty_until"),
    valuedOn: date("valued_on"),
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("accounts_household_idx").on(t.householdId)],
);

// Fotografia do saldo de cada conta por dia, para acompanhar a evolução do patrimônio.
export const balanceSnapshots = pgTable(
  "balance_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    balance: integer("balance").notNull(),
  },
  (t) => [uniqueIndex("balance_snapshots_account_date_idx").on(t.accountId, t.date), index("balance_snapshots_household_idx").on(t.householdId, t.date)],
);

export type CategoryKind = "income" | "expense";

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").$type<CategoryKind>().notNull(),
    color: text("color").notNull().default("#64748b"),
  },
  (t) => [index("categories_household_idx").on(t.householdId)],
);

export type Frequency = "weekly" | "monthly" | "quarterly" | "semiannual" | "yearly";
export type TxType = "income" | "expense" | "transfer";

export const recurrences = pgTable("recurrences", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  type: text("type").$type<"income" | "expense">().notNull(),
  amount: integer("amount").notNull(),
  description: text("description").notNull(),
  // Como pagar: chave Pix, boleto, débito automático etc.
  paymentInfo: text("payment_info"),
  frequency: text("frequency").$type<Frequency>().notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  generatedUntil: date("generated_until"),
  active: boolean("active").notNull().default(true),
  // Recebimento (ou pagamento) em partes: cada lançamento do banco cuja descrição contém este texto
  // abate a previsão do mês até ela zerar (ex.: "JR SISTEMAS" para a renda que chega em vários Pix).
  matchPattern: text("match_pattern"),
  // true = o valor muda todo mês (água, luz): o valor cadastrado é só estimativa até a conta chegar.
  variable: boolean("variable").notNull().default(false),
});

// Centro de custo (casa, cada veículo, cada animal…) ou projeto (reforma, viagem, compra grande).
// É uma dimensão independente da categoria.
export const centers = pgTable(
  "centers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").$type<"center" | "project">().notNull().default("center"),
    // Centro: orçamento por mês. Projeto: orçamento total (e o original, quando revisado).
    budget: integer("budget"),
    initialBudget: integer("initial_budget"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    // Projeto: quanto da obra/viagem já foi executado (0 a 100), informado à mão.
    progress: integer("progress"),
    notes: text("notes"),
    // Projeto em sociedade: quem divide, a parte dele (em centésimos de %) e o que ele pagou direto, fora das contas daqui.
    partnerName: text("partner_name"),
    partnerShareBps: integer("partner_share_bps"),
    partnerPaid: integer("partner_paid"),
    // Projeto de revenda: preço de venda. Sem data de venda é só estimativa; com data, foi vendido.
    salePrice: integer("sale_price"),
    soldOn: date("sold_on"),
    done: boolean("done").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("centers_household_idx").on(t.householdId)],
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    // Só em transferências: conta de destino.
    toAccountId: uuid("to_account_id").references(() => accounts.id, {
      onDelete: "cascade",
    }),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    type: text("type").$type<TxType>().notNull(),
    amount: integer("amount").notNull(), // sempre positivo
    date: date("date").notNull(),
    description: text("description").notNull(),
    notes: text("notes"),
    // Como pagar: chave Pix, boleto, débito automático etc.
    paymentInfo: text("payment_info"),
    // false = conta a pagar/receber ainda pendente. Em cartão é sempre true.
    paid: boolean("paid").notNull().default(true),
    // true = é uma conta a pagar/receber e aparece no checklist "Contas do mês".
    bill: boolean("bill").notNull().default(false),
    // Cartão: fatura (AAAA-MM do vencimento) a que a compra ou o pagamento pertence.
    invoiceMonth: text("invoice_month"),
    installmentGroup: uuid("installment_group"),
    installmentNumber: integer("installment_number"),
    installmentTotal: integer("installment_total"),
    recurrenceId: uuid("recurrence_id").references(() => recurrences.id, {
      onDelete: "set null",
    }),
    importHash: text("import_hash"),
    // Marca do lançamento do banco que foi absorvido por este (ex.: a entrada de uma transferência entre contas).
    mergedHash: text("merged_hash"),
    // true = custo fixo mensal (assinatura, seguro, mensalidade), mesmo quando cobrado no cartão.
    fixed: boolean("fixed").notNull().default(false),
    // Centro de custo ou projeto (no máximo um por lançamento, para nunca somar em dobro).
    centerId: uuid("center_id").references(() => centers.id, { onDelete: "set null" }),
    // Importação (arquivo ou JSON colado) que criou o lançamento, para poder desfazer.
    importBatchId: uuid("import_batch_id"),
    // Última alteração feita por uma pessoa (null = nunca editado depois de criado).
    updatedAt: timestamp("updated_at"),
    updatedBy: uuid("updated_by"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("tx_household_date_idx").on(t.householdId, t.date),
    index("tx_account_idx").on(t.accountId),
    index("tx_to_account_idx").on(t.toAccountId),
    index("tx_center_idx").on(t.centerId),
    uniqueIndex("tx_import_hash_idx").on(t.householdId, t.importHash),
  ],
);

export const budgets = pgTable(
  "budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [uniqueIndex("budgets_category_idx").on(t.householdId, t.categoryId)],
);

export const goals = pgTable("goals", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  targetAmount: integer("target_amount").notNull(),
  savedAmount: integer("saved_amount").notNull().default(0),
  deadline: date("deadline"),
  // goal = meta de economia; provision = provisão para uma despesa futura certa (IPVA, IPTU, seguro…).
  kind: text("kind").$type<"goal" | "provision">().notNull().default("goal"),
  // true = o valor guardado está nas contas do dia a dia e por isso sai do saldo livre.
  heldInCash: boolean("held_in_cash").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Regras de categorização automática na importação: se a descrição contém `pattern`.
export const rules = pgTable("rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(),
  categoryId: uuid("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  // true = o que casa com a regra é custo fixo mensal.
  fixed: boolean("fixed").notNull().default(false),
  // true = vale também para parcelas (ex.: seguro parcelado que renova todo ano).
  fixedInstallments: boolean("fixed_installments").notNull().default(false),
});

// Chaves de acesso à API (para cadastrar dados por fora do app). Guardamos só o hash.
export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  householdId: uuid("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  // Permissões separadas por vírgula: read (consultar) e write (cadastrar). Não existe permissão de excluir.
  scopes: text("scopes").notNull().default("read,write"),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
});

// Registro de uso da API: qual chave, que operação, quando e se foi aceita. Sem dados dos lançamentos.
export const apiAudit = pgTable(
  "api_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
    keyName: text("key_name").notNull(),
    operation: text("operation").notNull(),
    status: text("status").$type<"ok" | "denied">().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("api_audit_household_idx").on(t.householdId, t.createdAt)],
);

// Divisão de um gasto com outras pessoas: quanto cada uma deve e se já pagou.
export const splits = pgTable(
  "splits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    person: text("person").notNull(),
    amount: integer("amount").notNull(),
    paid: boolean("paid").notNull().default(false),
    paidAt: date("paid_at"),
    // Receita (Pix, depósito) com que a pessoa pagou a parte dela: é reembolso, não renda.
    paymentTransactionId: uuid("payment_transaction_id").references(() => transactions.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("splits_household_idx").on(t.householdId), index("splits_transaction_idx").on(t.transactionId)],
);

// Divisão automática: toda despesa cuja descrição contém `pattern` é dividida com `person`.
export const splitRules = pgTable(
  "split_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    pattern: text("pattern").notNull(),
    person: text("person").notNull(),
    // Parte da pessoa em centésimos de por cento (5000 = metade).
    shareBps: integer("share_bps").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("split_rules_household_idx").on(t.householdId)],
);

/** OAuth grants dedicated to MCP; revoking the original API key cascades. */
export const mcpGrants = pgTable("mcp_grants", {
  codeHash: text("code_hash").primaryKey(),
  apiKeyId: uuid("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  challenge: text("challenge").notNull(),
  scope: text("scope").notNull(),
  resource: text("resource").notNull(),
  codeExpiresAt: timestamp("code_expires_at").notNull(),
  accessHash: text("access_hash").unique(),
  accessExpiresAt: timestamp("access_expires_at"),
  refreshHash: text("refresh_hash").unique(),
  refreshExpiresAt: timestamp("refresh_expires_at"),
});

export const mcpTransactionDrafts = pgTable("mcp_transaction_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  grantId: text("grant_id").notNull().references(() => mcpGrants.codeHash, { onDelete: "cascade" }),
  reference: text("reference").notNull(),
  accountId: uuid("account_id").notNull(),
  categoryId: uuid("category_id"),
  type: text("type").$type<CategoryKind>().notNull(),
  amount: integer("amount").notNull(),
  date: date("date").notNull(),
  description: text("description").notNull(),
  paid: boolean("paid").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  approvedAt: timestamp("approved_at"),
  transactionId: uuid("transaction_id"),
}, (t) => [uniqueIndex("mcp_draft_grant_reference_idx").on(t.grantId, t.reference)]);

// Histórico de importações (arquivo OFX/CSV ou JSON colado), para conferir e desfazer.
export const importBatches = pgTable(
  "import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    source: text("source").$type<"file" | "json">().notNull(),
    label: text("label").notNull(),
    count: integer("count").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    undoneAt: timestamp("undone_at"),
    undoneCount: integer("undone_count"),
  },
  (t) => [index("import_batches_household_idx").on(t.householdId, t.createdAt)],
);

export type ScenarioItem =
  // Valor mensal a partir de um mês (positivo = entra, negativo = sai); months null = sem fim.
  | { kind: "monthly"; label: string; amount: number; start: string; months: number | null }
  // Valor único num mês.
  | { kind: "once"; label: string; amount: number; month: string }
  // Compra parcelada sem juros.
  | { kind: "installments"; label: string; total: number; n: number; start: string }
  // Financiamento com juros (tabela Price): entrada no primeiro mês e n parcelas a partir do seguinte.
  | { kind: "financing"; label: string; principal: number; down: number; rateBpsMonth: number; n: number; start: string };

// Cenários do laboratório de decisões: nada aqui altera lançamentos reais.
export const scenarios = pgTable(
  "scenarios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    items: jsonb("items").$type<ScenarioItem[]>().notNull().default([]),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("scenarios_household_idx").on(t.householdId)],
);

// Alertas dispensados pela pessoa (cada alerta tem uma chave estável).
export const dismissedInsights = pgTable(
  "dismissed_insights",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    dismissedAt: timestamp("dismissed_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dismissed_insights_idx").on(t.householdId, t.key)],
);

export type ClosingSnapshot = {
  income: number;
  expense: number;
  plannedIncome: number;
  plannedExpense: number;
  pendingBills: number;
  netWorth: number | null;
  categories: { name: string; total: number; budget: number | null }[];
};

// Fechamento do mês: guarda os números do dia em que foi fechado; reabrir fica registrado.
export const monthClosings = pgTable(
  "month_closings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    snapshot: jsonb("snapshot").$type<ClosingSnapshot>().notNull(),
    closedAt: timestamp("closed_at").notNull().defaultNow(),
    closedBy: text("closed_by").notNull(),
    reopenedAt: timestamp("reopened_at"),
    reopenedBy: text("reopened_by"),
  },
  (t) => [index("month_closings_idx").on(t.householdId, t.month)],
);
