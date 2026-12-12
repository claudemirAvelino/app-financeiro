import {
  boolean,
  date,
  index,
  integer,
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
export type AccountType = "checking" | "savings" | "cash" | "credit_card" | "investment" | "asset" | "loan";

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

export type Frequency = "weekly" | "monthly" | "yearly";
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
});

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
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("tx_household_date_idx").on(t.householdId, t.date),
    index("tx_account_idx").on(t.accountId),
    index("tx_to_account_idx").on(t.toAccountId),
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
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
});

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
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("splits_household_idx").on(t.householdId), index("splits_transaction_idx").on(t.transactionId)],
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
