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
- **Orçamento** por categoria e **metas** de economia.
- **Família** — cada pessoa tem seu login; quem entra com o código de convite compartilha os mesmos dados.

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
