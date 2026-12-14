# Meu Financeiro

Controle financeiro da família: gastos, ganhos, cartões, contas do mês, orçamento e metas.
Funciona no computador e no celular (dá para instalar na tela inicial como app).

## O que tem

- **Lançamentos** — despesas, receitas e transferências; parcelamento; contas fixas (semanal, mensal, anual).
- **Contas do mês** — checklist das contas a pagar, com um check por item e a forma de pagamento
  (chave Pix, boleto, débito automático…) junto de cada conta, com botão de copiar. Inclui as faturas de cartão.
- **Cartões de crédito** — fatura por mês conforme fechamento/vencimento, parcelas futuras, limite usado, pagamento de fatura.
- **Importar extrato** — arquivos OFX ou CSV do banco; conferência antes de gravar, sem duplicar o que já entrou,
  com categoria sugerida por regras e pelo histórico.
- **Patrimônio** — o que você tem (contas, investimentos, bens) menos o que deve (financiamentos, empréstimos,
  cartões), com a evolução mês a mês. Investimentos e saldos devedores vêm do banco pelo Open Finance; imóvel e
  veículo entram com o valor estimado. Aplicações e resgates viram transferências, sem contar como despesa ou receita.
- **Planejamento** — quanto sobrou em cada mês (receitas, custos fixos, parcelas e gastos variáveis), projeção dos
  próximos 12 meses e o calendário de quando cada parcelamento termina. A projeção usa as contas fixas cadastradas,
  as parcelas que faltam e a média dos últimos 3 meses completos; os mesmos números saem em `GET /api/v1/planning`.
- **Orçamento** por categoria e **metas** de economia.
- **Família** — cada pessoa tem seu login; quem entra com o código de convite compartilha os mesmos dados.

## Planejamento, simulações e controle

- **Saldo livre** (tela inicial): saldo em contas − tudo o que vence até a véspera da próxima receita prevista (ou o fim do mês) − reservas guardadas nas próprias contas. O cartão mostra a conta completa.
- **Projeção** de 12, 24 ou 36 meses, por mês, trimestre, semestre ou ano, separando o que é confirmado (contas fixas e parcelas cadastradas) do que é estimado (média dos últimos meses completos). Parte do saldo previsto para o fim do mês corrente.
- **Simulações**: simulador rápido de compra (parcelas, juros pela tabela Price, custo em horas de trabalho) e cenários guardados à parte. Nenhum cenário cria, altera ou apaga lançamentos.
- **Alertas** explicáveis (saldo negativo previsto, possível lançamento em dobro, vencimentos concentrados, parcelas terminando, custo fixo que subiu, categoria acima da média, assinaturas prováveis), que podem ser dispensados.
- **Indicadores** com a fórmula escrita ao lado de cada um; quando falta dado, o motivo aparece no lugar do número.
- **Fechamento do mês**: previsto x realizado; mês fechado recusa alterações (tela, importação e API) até ser reaberto, e a reabertura fica registrada.
- **Centros de custo e projetos** (orçamento, pago, a pagar, execução), **provisões** para gastos anuais e **inventário** de bens (valor de compra, data, garantia).
- **Importação com histórico**: cada arquivo vira um lote que pode ser desfeito (só o que não foi editado e não está em mês fechado). Também aceita JSON colado, com conferência antes de gravar.
- **Cópia dos dados** em Ajustes: CSV dos lançamentos e JSON completo (sem senhas, chaves ou conexões bancárias). A restauração só entra numa família sem lançamentos.

### API por chave

Chaves criadas em Ajustes têm permissão (só consulta ou consulta e cadastro) e validade opcional; cada chamada fica registrada e há limite de 120 chamadas por minuto por chave. A descrição completa fica em `/api/v1/openapi.json`.

| Rota | O que faz |
| --- | --- |
| `GET /api/v1/context` | contas, categorias, centros e regras |
| `GET /api/v1/transactions` | lançamentos por período |
| `PATCH` e `DELETE /api/v1/transactions/{id}` | altera ou exclui um lançamento (permissão de cadastro, mês aberto, fica na auditoria) |
| `PATCH` e `DELETE /api/v1/recurrences/{id}` | altera valor, descrição ou dia de uma conta fixa, ou a encerra |
| `GET` e `POST /api/v1/split-rules` | divisão automática de um gasto com outra pessoa; o Pix dela vira reembolso, não renda |
| `PATCH /api/v1/accounts/{id}` | altera nome, tipo (inclusive para vale/benefício) ou arquiva uma conta |
| `GET /api/v1/planning` | patrimônio, histórico mensal, projeção e parcelamentos |
| `GET /api/v1/summary` | saldo livre, indicadores e alertas |
| `POST /api/v1/simulate` | simula itens sobre a projeção, sem gravar |
| `POST /api/v1/batch` | cadastra em lote (reenvio com o mesmo `ref` não duplica); `?dryRun=1` só valida |
| `POST /api/v1/sync` | atualiza os bancos conectados |

Limitação conhecida: o acesso via MCP/OAuth (ChatGPT) ainda não segue a permissão e a validade das chaves.

## Rodar localmente

Precisa de Node 20+ e um Postgres.

```bash
cp .env.example .env.local   # ajuste DATABASE_URL
npm install
npm run db:migrate
npm run dev
```

Testes: `npm test` · Tipos: `npm run typecheck` · Lint: `npm run lint`

## Publicar (Vercel + Postgres)

1. Crie um banco Postgres (ex.: Neon, pela aba Storage da Vercel) e copie a URL de conexão.
2. Importe este repositório na Vercel e defina as variáveis:
   - `DATABASE_URL` — URL do Postgres
   - `SIGNUP_MODE=invite` — depois de criar a sua conta, para que só entre quem tiver o código de convite
3. O script `vercel-build` aplica as migrações e faz o build.

## Estrutura

- `src/db/schema.ts` — tabelas (valores sempre em centavos; datas como `AAAA-MM-DD`)
- `src/lib/` — regras de negócio puras (dinheiro, datas, fatura do cartão, recorrência, leitura de OFX/CSV) e consultas
- `src/actions/` — gravações (server actions), sempre limitadas à família do usuário logado
- `src/app/(app)/` — telas; `src/components/` — componentes
- `drizzle/` — migrações SQL geradas por `npm run db:generate`

## Próximos passos possíveis

- Sincronização automática via Open Finance (agregador como Pluggy/Belvo), reaproveitando o fluxo de importação.
- Leitura de fatura em PDF ou foto de cupom.
- Lembretes de vencimento por e-mail ou notificação.

## Open Finance (Pluggy)

Com `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` configurados, a tela **Contas e cartões** ganha a seção
"Bancos conectados": a pessoa autoriza o banco pelo widget do Pluggy (somente leitura) e o app cria as contas e
cartões e importa os lançamentos.

- Primeira sincronização: últimos 90 dias; o saldo inicial da conta é ajustado para bater com o saldo do banco.
- Depois: só o que o Pluggy registrou desde a última sincronização (botão "Sincronizar agora" ou automaticamente,
  em segundo plano, quando alguém abre o app e a conexão está há mais de 6 horas sem atualizar).
- Lançamentos pendentes não entram; cada lançamento é importado uma única vez (`importHash = pluggy:<id>`).
- Pagamento de fatura: o crédito no cartão e o débito de mesmo valor na conta (±4 dias) viram uma transferência
  conta → cartão, para a despesa não contar duas vezes.
- Desconectar apaga a conexão no Pluggy; contas e lançamentos já importados permanecem.
- Transferências entre contas da própria família (mesmo valor saindo de uma conta e entrando em outra, no mesmo dia
  ou no seguinte) viram uma transferência só e não contam como receita nem despesa.
- Baixa automática: quando o pagamento ou recebimento de uma conta prevista (em "Contas do mês") chega pelo banco,
  o lançamento do banco assume o lugar da previsão, com valor e data reais — valor igual (±2%) ou mesma categoria
  com valor parecido, até 7 dias de diferença.

O código fica em `src/lib/pluggy/` (cliente da API, conversões e sincronização) e `src/actions/bank.ts`.

Webhook: registre `https://<seu-domínio>/api/pluggy/webhook` no painel do Pluggy (evento `all`). O aviso só dispara
uma sincronização daquele item; os dados vêm sempre da API. Com `PLUGGY_WEBHOOK_SECRET` definido, a assinatura
`X-Pluggy-Signature` passa a ser exigida e o evento `transactions/deleted` remove os lançamentos correspondentes.

## Meu Financeiro no ChatGPT via MCP

O servidor usa o SDK TypeScript oficial do MCP em Streamable HTTP sem sessão, com OAuth e PKCE S256.
As ferramentas de consulta usam `finance:read`. A autorização de escrita é opcional e usa
`finance:read finance:write`. A família é identificada pela concessão OAuth. Nenhuma operação
recebe um identificador de família do assistente.

| Campo no ChatGPT | Valor |
| --- | --- |
| Nome | Meu Financeiro |
| URL do servidor MCP | `https://app-financeiro-pink.vercel.app/api/mcp` |
| Autenticação | OAuth |
| Client ID personalizado | `meu-financeiro-chatgpt` |
| Client Secret | Vazio para cliente público. Se a tela exigir segredo, use o mesmo valor de `MCP_CHATGPT_CLIENT_SECRET` na Vercel. |
| Escopos, se solicitados | `finance:read` |
| Callback padrão | `https://chatgpt.com/connector_platform_oauth_redirect` |

A descoberta é automática. Se a tela mostrar outra URL de callback, configure a URL exata em
`MCP_CHATGPT_REDIRECT_URI` na Vercel e publique novamente. Para usar um segredo de cliente,
gere um valor aleatório e salve-o em `MCP_CHATGPT_CLIENT_SECRET` na Vercel e no campo seguro do ChatGPT.
O segredo de cliente é uma credencial OAuth distinta da chave `fin_…` gerada no app.
O servidor usa um cliente pré-registrado e aceita tanto cliente público com PKCE quanto cliente confidencial.

Antes de conectar, crie uma chave dedicada em **Ajustes → Acesso para assistente**. No consentimento,
entre com sua conta do Meu Financeiro e selecione essa chave pelo nome.
O valor da chave fica no app. Para revogar esta conexão sem interromper outros clientes,
exclua a chave dedicada. Isso invalida as concessões OAuth ligadas a ela.

As ferramentas disponíveis consultam contas e cartões, saldos, categorias, recorrências, orçamentos,
metas, parcelas, receitas e despesas. Para somas completas use `finance_period` ou `finance_month`.
O consolidado usa a data do lançamento e informa separadamente valores marcados como pagos e pendências.
Consulte `nextOffset` para paginar os detalhes retornados por `finance_transactions`.

### Cadastro de receitas e despesas com confirmação

Após publicar esta versão, configure os escopos `finance:read finance:write` e conecte novamente
para aprovar as novas permissões. A autorização anterior continua oferecendo as consultas.
Se o plugin instalado não permitir ajustar os escopos, crie outro cliente no ChatGPT com os
dois escopos e configure o callback adicional exato em `MCP_CHATGPT_WRITE_REDIRECT_URI`
na Vercel. Mantenha `MCP_CHATGPT_REDIRECT_URI` com a URL do plugin existente.

Com escrita autorizada, `finance_prepare_transaction` prepara um lançamento simples e retorna
um link de revisão que expira em 15 minutos. Abra o link e confira tipo, valor, data, conta,
categoria e situação. O lançamento é gravado ao clicar em **Confirmar lançamento** no
Meu Financeiro, com a mesma conta de usuário usada no consentimento. `finance_transaction_status`
consulta o resultado. Reenvios com a mesma referência e confirmações repetidas não duplicam itens.
Use uma referência nova para uma nova intenção. Para revogar, exclua a chave dedicada.

Este fluxo cadastra receitas e despesas simples. Edição, exclusão, transferências, parcelas
e recorrências ficam fora das ferramentas de escrita. A API v1 mantém seus contratos próprios.

### Teste integrado de OAuth e MCP

Aplique as migrações a um PostgreSQL local descartável chamado `financeiro_test*`.
Inicie o app local com as variáveis de teste e use as mesmas no runner:

```bash
export MCP_ORIGIN=http://127.0.0.1:3004
export MCP_CHATGPT_REDIRECT_URI=https://client.example.test/callback
npm run db:migrate
npm run dev -- --hostname 127.0.0.1 --port 3004
# Em outro terminal, com as mesmas variáveis:
npx --no-install tsx --test tests/mcp.integration.ts
```

Para testar o modo confidencial, defina o mesmo segredo fictício em ambos os terminais.
