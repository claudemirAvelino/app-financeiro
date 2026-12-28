// Descrição OpenAPI 3.1 da API por chave. Não contém dados: só o contrato, com exemplos fictícios.

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});
const common = {
  "401": error("Chave ausente, inválida ou vencida."),
  "403": error("A chave não tem a permissão necessária."),
  "429": error("Limite de 120 chamadas por minuto por chave."),
};
const json = (schema: object, example?: unknown) => ({ "application/json": { schema, ...(example !== undefined && { example }) } });
const ok = (description: string, schema: object = { type: "object" }) => ({ "200": { description, content: json(schema) }, ...common });

const spec = {
  openapi: "3.1.0",
  info: {
    title: "Meu Financeiro — API",
    version: "1.10.0",
    description:
      "Valores sempre em centavos inteiros (R$ 12,34 = 1234). Datas AAAA-MM-DD, meses AAAA-MM, fuso America/Sao_Paulo. " +
      "A API só registra dados; não faz pagamentos. Editar e excluir lançamentos exige permissão write, respeita mês fechado e fica na auditoria. " +
      "Chaves são criadas em Ajustes → Acesso para assistente, com permissão de consulta (read) ou consulta e cadastro (write).",
  },
  servers: [{ url: "/" }],
  security: [{ apiKey: [] }],
  paths: {
    "/api/v1/context": {
      get: { summary: "Contas, categorias, centros, contas fixas e a data de hoje", description: "Permissão: read. Consulte antes de cadastrar, para usar os nomes existentes.", responses: ok("Contexto da família.") },
    },
    "/api/v1/transactions": {
      get: {
        summary: "Lançamentos com filtros",
        description: "Permissão: read. Até 2000 lançamentos por chamada; `truncated` avisa quando há mais.",
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
          { name: "accountId", in: "query", schema: { type: "string", format: "uuid" } },
        ],
        responses: { ...ok("Lista de lançamentos."), "400": error("Filtro inválido.") },
      },
    },
    "/api/v1/transactions/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      patch: {
        summary: "Altera campos de um lançamento",
        description: "Permissão: write. Envie só os campos a mudar: type (converte despesa ou receita em transferência e vice-versa), amountCents, date, description, account, toAccount, category, center, paid, invoiceMonth, notes. Devolve o antes e o depois.",
        requestBody: { required: true, content: json({ type: "object" }, { category: "Mercado", paid: true }) },
        responses: { ...ok("Lançamento alterado."), "400": error("Campo inválido."), "404": error("Lançamento não encontrado."), "409": error("Mês fechado.") },
      },
      delete: {
        summary: "Exclui um lançamento",
        description: "Permissão: write. `scope=following` exclui também as parcelas seguintes do mesmo parcelamento. Devolve o que foi excluído. Lançamento vindo do banco pode voltar na próxima sincronização.",
        parameters: [{ name: "scope", in: "query", schema: { type: "string", enum: ["one", "following"] } }],
        responses: { ...ok("Lançamentos excluídos."), "404": error("Lançamento não encontrado."), "409": error("Mês fechado.") },
      },
    },
    "/api/v1/centers": {
      post: {
        summary: "Cria um centro de custo ou projeto",
        description: "Permissão: write. Campos: name, kind (center ou project), budgetCents, startDate, endDate, notes. Reenviar o mesmo nome não duplica. Para ligar um lançamento, use PATCH no lançamento com o campo center.",
        requestBody: { required: true, content: json({ type: "object" }, { name: "Reforma", kind: "project" }) },
        responses: { ...ok("Centro já existia."), "201": { description: "Centro criado." }, "400": error("Campo inválido.") },
      },
    },
    "/api/v1/centers/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      patch: {
        summary: "Altera a sociedade, a venda e as anotações de um projeto",
        description: "Permissão: write. Campos: notes, partnerName (null desfaz a sociedade), partnerPercent (parte do sócio), partnerPaidCents (total pago direto por ele), salePriceCents (preço de venda) e soldOn (data da venda; sem ela o preço é estimativa).",
        requestBody: { required: true, content: json({ type: "object" }, { partnerName: "Sócio", partnerPercent: 50, partnerPaidCents: 27000 }) },
        responses: { ...ok("Projeto alterado."), "400": error("Campo inválido."), "404": error("Projeto não encontrado.") },
      },
    },
    "/api/v1/recurrences/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      patch: {
        summary: "Altera valor, descrição ou dia de uma conta fixa",
        description: "Permissão: write. Campos: amountCents, description, day (dia do mês), matchPattern (trecho do extrato que dá baixa sozinho; null desliga) e variable (valor muda todo mês). Reflete nos lançamentos ainda não pagos. Os ids vêm de /api/v1/context.",
        requestBody: { required: true, content: json({ type: "object" }, { day: 12 }) },
        responses: { ...ok("Conta fixa alterada."), "400": error("Campo inválido."), "404": error("Conta fixa não encontrada.") },
      },
      delete: {
        summary: "Encerra uma conta fixa",
        description: "Permissão: write. Apaga os lançamentos ainda não pagos e para de gerar novos; os já pagos ficam.",
        responses: { ...ok("Conta fixa encerrada."), "404": error("Conta fixa não encontrada.") },
      },
    },
    "/api/v1/split-rules": {
      get: { summary: "Divisões automáticas cadastradas", description: "Permissão: read.", responses: ok("Lista de divisões automáticas.") },
      post: {
        summary: "Cria uma divisão automática de gasto com outra pessoa",
        description: "Permissão: write. Toda despesa cuja descrição contém `pattern` passa a ser dividida com `person`; o Pix do mesmo valor em nome dela, até 45 dias depois, é tratado como reembolso (não renda). Aplica na hora aos últimos meses.",
        requestBody: { required: true, content: json({ type: "object" }, { pattern: "STREAMING EXEMPLO", person: "Fulano de Tal", percent: 50 }) },
        responses: { ...ok("Divisão criada e aplicada."), "400": error("Campo inválido.") },
      },
    },
    "/api/v1/accounts/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      patch: {
        summary: "Altera nome, tipo ou arquiva uma conta",
        description: "Permissão: write. `type` troca entre checking, savings, cash e benefit (vale: não entra em saldo, renda nem patrimônio).",
        requestBody: { required: true, content: json({ type: "object" }, { type: "benefit" }) },
        responses: { ...ok("Conta alterada."), "400": error("Campo inválido."), "404": error("Conta não encontrada.") },
      },
    },
    "/api/v1/planning": {
      get: { summary: "Sobra dos últimos meses, projeção de 12 meses, parcelamentos e patrimônio", description: "Permissão: read.", responses: ok("Planejamento.") },
    },
    "/api/v1/summary": {
      get: { summary: "Saldo livre de hoje, indicadores com fórmula e alertas", description: "Permissão: read.", responses: ok("Panorama.") },
    },
    "/api/v1/simulate": {
      post: {
        summary: "Simula compras, financiamentos e mudanças de renda sobre a projeção",
        description: "Permissão: read. Não grava nada (`persisted: false`).",
        requestBody: {
          required: true,
          content: json({ $ref: "#/components/schemas/Simulation" }, {
            horizon: 24,
            items: [
              { kind: "installments", label: "Geladeira", totalCents: 360000, n: 10, start: "2027-01" },
              { kind: "financing", label: "Carro", principalCents: 8000000, downCents: 2000000, ratePercentMonth: 1.49, n: 48, start: "2027-03" },
            ],
          }),
        },
        responses: { ...ok("Comparação entre a projeção base e a simulada."), "400": error("Corpo inválido.") },
      },
    },
    "/api/v1/batch": {
      post: {
        summary: "Cadastra contas, categorias, regras e lançamentos em lote",
        description:
          "Permissão: write. Cada item é independente e recebe `created`, `exists` ou `error`. Reenviar o mesmo `ref` devolve `exists` " +
          "sem duplicar. Contas e categorias com nome equivalente a um existente não são criadas de novo. `?dryRun=1` valida sem gravar.",
        parameters: [{ name: "dryRun", in: "query", schema: { type: "string", enum: ["1"] } }],
        requestBody: {
          required: true,
          content: json({ $ref: "#/components/schemas/Batch" }, {
            transactions: [
              { ref: "exemplo-2027-01-05-mercado", type: "expense", amountCents: 15990, date: "2027-01-05", description: "Mercado", account: "Conta Exemplo", category: "Mercado" },
              { ref: "exemplo-tv", type: "expense", amountCents: 300000, date: "2027-01-10", description: "TV", account: "Cartão Exemplo", installments: 10 },
            ],
          }),
        },
        responses: { ...ok("Resultado item a item.", { $ref: "#/components/schemas/BatchResult" }), "400": error("JSON ou estrutura inválidos.") },
      },
    },
    "/api/v1/sync": {
      post: { summary: "Sincroniza agora os bancos conectados", description: "Permissão: write.", responses: { ...ok("Resultado por conexão."), "503": error("Open Finance não configurado.") } },
    },
  },
  components: {
    securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Authorization: Bearer fin_…" } },
    schemas: {
      Error: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
      Transaction: {
        type: "object",
        required: ["type", "amountCents", "date", "description", "account"],
        properties: {
          ref: { type: "string", maxLength: 100, description: "Identificador estável de quem envia; garante que reenviar não duplica." },
          type: { enum: ["income", "expense", "transfer"] },
          amountCents: { type: "integer", minimum: 1 },
          date: { type: "string", format: "date" },
          description: { type: "string", maxLength: 200 },
          account: { type: "string", description: "Nome da conta ou cartão já cadastrado." },
          toAccount: { type: "string", description: "Só em transferência. Para cartão, é pagamento de fatura." },
          category: { type: "string" },
          center: { type: "string", description: "Nome de um centro de custo ou projeto já cadastrado." },
          paid: { type: "boolean", default: true },
          notes: { type: "string", maxLength: 1000 },
          paymentInfo: { type: "string", maxLength: 500 },
          installments: { type: "integer", minimum: 1, maximum: 72, default: 1, description: "amountCents é o total; os centavos que sobram vão na primeira parcela." },
          repeat: { enum: ["none", "weekly", "monthly", "quarterly", "semiannual", "yearly"], default: "none" },
        },
      },
      Batch: {
        type: "object",
        properties: {
          accounts: { type: "array", maxItems: 50, items: { type: "object", required: ["name", "type"], properties: { name: { type: "string" }, type: { enum: ["checking", "savings", "cash", "credit_card", "investment", "asset", "loan"] }, initialBalanceCents: { type: "integer" }, closingDay: { type: "integer" }, dueDay: { type: "integer" }, creditLimitCents: { type: "integer" } } } },
          categories: { type: "array", maxItems: 100, items: { type: "object", required: ["name", "kind"], properties: { name: { type: "string" }, kind: { enum: ["income", "expense"] } } } },
          rules: { type: "array", maxItems: 100, items: { type: "object", required: ["pattern", "category", "kind"], properties: { pattern: { type: "string" }, category: { type: "string" }, kind: { enum: ["income", "expense"] }, fixed: { type: "boolean" }, fixedInstallments: { type: "boolean" } } } },
          transactions: { type: "array", maxItems: 500, items: { $ref: "#/components/schemas/Transaction" } },
        },
      },
      ItemResult: { type: "object", required: ["index", "status"], properties: { index: { type: "integer" }, status: { enum: ["created", "exists", "error"] }, message: { type: "string" } } },
      BatchResult: {
        type: "object",
        properties: Object.fromEntries(["accounts", "categories", "rules", "transactions"].map((k) => [k, { type: "array", items: { $ref: "#/components/schemas/ItemResult" } }])),
      },
      Simulation: {
        type: "object",
        required: ["items"],
        properties: {
          horizon: { enum: [12, 24, 36], default: 24 },
          items: {
            type: "array", minItems: 1, maxItems: 30,
            items: {
              oneOf: [
                { type: "object", required: ["kind", "amountCents", "start"], properties: { kind: { const: "monthly" }, label: { type: "string" }, amountCents: { type: "integer", description: "Positivo entra, negativo sai." }, start: { type: "string" }, months: { type: ["integer", "null"] } } },
                { type: "object", required: ["kind", "amountCents", "month"], properties: { kind: { const: "once" }, label: { type: "string" }, amountCents: { type: "integer" }, month: { type: "string" } } },
                { type: "object", required: ["kind", "totalCents", "n", "start"], properties: { kind: { const: "installments" }, label: { type: "string" }, totalCents: { type: "integer" }, n: { type: "integer" }, start: { type: "string" } } },
                { type: "object", required: ["kind", "principalCents", "ratePercentMonth", "n", "start"], properties: { kind: { const: "financing" }, label: { type: "string" }, principalCents: { type: "integer" }, downCents: { type: "integer" }, ratePercentMonth: { type: "number", description: "Juros ao mês, em %. Obrigatório: nunca se presume zero." }, n: { type: "integer" }, start: { type: "string" } } },
              ],
            },
          },
        },
      },
    },
  },
};

export function GET() {
  return Response.json(spec, { headers: { "Cache-Control": "public, max-age=3600" } });
}
