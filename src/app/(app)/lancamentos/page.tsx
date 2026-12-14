import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getCenters, listTransactions } from "@/lib/queries";
import { addMonthsToMonth, formatMonth, monthEnd, monthStart, resolveMonth } from "@/lib/dates";
import { isUUID } from "@/lib/guards";
import { MonthNav } from "@/components/MonthNav";
import { TxList } from "@/components/TxList";
import { Empty, Money, PageHeader } from "@/components/ui";
import { NewTransactionButton } from "@/components/AppData";

export const metadata = { title: "Lançamentos" };

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined)) || undefined;
  const month = resolveMonth(sp.m);
  const conta = isUUID(one("conta")) ? one("conta") : undefined;
  const categoria = isUUID(one("categoria")) ? one("categoria") : undefined;
  const tipo = ["income", "expense", "transfer"].includes(one("tipo") ?? "") ? (one("tipo") as "income" | "expense" | "transfer") : undefined;
  const status = ["paid", "pending"].includes(one("status") ?? "") ? (one("status") as "paid" | "pending") : undefined;
  const q = one("q")?.slice(0, 80);
  const centro = isUUID(one("centro")) ? one("centro") : undefined;
  // Custo do mês da tela inicial: em conta pela data, cartão pela fatura que vence no mês.
  const custo = one("custo") === "1" && !centro ? "1" : undefined;

  // Com centro ou projeto escolhido a lista mostra todos os meses: um projeto atravessa vários.
  const [accounts, categories, centers, rows] = await Promise.all([
    getAccounts(user.householdId),
    getCategories(user.householdId),
    getCenters(user.householdId),
    listTransactions(user.householdId, {
      ...(centro ? {} : { from: monthStart(month), to: monthEnd(month) }),
      accountId: conta, categoryId: categoria, type: tipo, status, q, centerId: centro,
      costMonth: custo ? month : undefined,
    }),
  ]);
  const center = centers.find((c) => c.id === centro);
  const income = rows.filter((r) => r.type === "income").reduce((s, r) => s + r.amount, 0);
  const expense = rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.amount, 0);
  const filtered = Boolean(conta || categoria || tipo || status || q || centro || custo);
  const monthName = formatMonth(month).split(" ")[0].toLowerCase();
  // Custo: o que saiu em conta + compras do cartão das faturas do mês, menos os estornos no cartão.
  const cardRows = rows.filter((r) => r.accountType === "credit_card");
  const cardCost = cardRows.reduce((s, r) => s + (r.type === "expense" ? r.amount : -r.amount), 0);
  const cashCost = rows.filter((r) => r.accountType !== "credit_card").reduce((s, r) => s + r.amount, 0);

  return (
    <>
      <PageHeader title="Lançamentos">
        <MonthNav month={month} basePath="/lancamentos" params={{ conta, categoria, tipo, status, q, centro, custo }} />
        <NewTransactionButton>+ Novo</NewTransactionButton>
      </PageHeader>

      <form className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" action="/lancamentos">
        <input type="hidden" name="m" value={month} />
        {centro && <input type="hidden" name="centro" value={centro} />}
        {custo && <input type="hidden" name="custo" value={custo} />}
        <input name="q" defaultValue={q} placeholder="Buscar descrição" className="input col-span-2 sm:col-span-1" aria-label="Buscar" />
        <select name="conta" defaultValue={conta ?? ""} className="input" aria-label="Conta">
          <option value="">Todas as contas</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select name="categoria" defaultValue={categoria ?? ""} className="input" aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select name="tipo" defaultValue={tipo ?? ""} className="input" aria-label="Tipo">
          <option value="">Todos os tipos</option>
          <option value="expense">Despesas</option>
          <option value="income">Receitas</option>
          <option value="transfer">Transferências</option>
        </select>
        <select name="status" defaultValue={status ?? ""} className="input" aria-label="Situação">
          <option value="">Pagos e pendentes</option>
          <option value="paid">Pagos</option>
          <option value="pending">Pendentes</option>
        </select>
        <div className="flex gap-2">
          <button className="btn flex-1" type="submit">Filtrar</button>
          {filtered && <Link href={`/lancamentos?m=${month}`} className="btn" aria-label="Limpar filtros">✕</Link>}
        </div>
      </form>

      {center && (
        <p className="mb-3 text-sm">
          {center.kind === "project" ? "Projeto" : "Centro de custo"}: <b>{center.name}</b> · todos os meses.{" "}
          <Link href={`/lancamentos?m=${month}`} className="font-medium text-primary">Ver tudo</Link>
        </p>
      )}

      {custo && (
        <div className="card mb-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p>
              <b>Custo de {monthName}</b>: o que sai das contas no mês. Despesas em conta pela data e, no cartão, as compras das
              faturas que vencem em {monthName} (feitas em {formatMonth(addMonthsToMonth(month, -1)).split(" ")[0].toLowerCase()}).
            </p>
            <Link href={`/lancamentos?m=${month}`} className="shrink-0 font-medium text-primary">Ver todos do mês</Link>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
            <span className="text-muted">Em conta <Money cents={cashCost} className="ml-1 font-semibold text-text" /></span>
            <span className="text-muted">Faturas do cartão <Money cents={cardCost} className="ml-1 font-semibold text-text" /></span>
            <span className="text-muted">Total <Money cents={cashCost + cardCost} className="ml-1 font-semibold text-text" /></span>
          </div>
          <p className="mt-2 text-xs text-muted">
            No mês atual, o painel da tela inicial também soma os custos fixos que ainda não caíram (financiamento, seguro…),
            que ainda não são lançamentos.
          </p>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span className="text-muted">Receitas <Money cents={income} className="ml-1 font-semibold text-income" /></span>
        <span className="text-muted">Despesas <Money cents={expense} className="ml-1 font-semibold text-text" /></span>
        <span className="text-muted">Resultado <Money cents={income - expense} signed className="ml-1 font-semibold" /></span>
        <span className="text-muted">{rows.length} lançamento{rows.length === 1 ? "" : "s"}</span>
      </div>

      {rows.length === 0 ? (
        <Empty>{filtered ? "Nenhum lançamento com esses filtros." : "Nenhum lançamento neste mês."}</Empty>
      ) : (
        <TxList rows={rows} />
      )}
    </>
  );
}
