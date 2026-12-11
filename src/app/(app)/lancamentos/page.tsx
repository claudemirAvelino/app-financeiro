import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, listTransactions } from "@/lib/queries";
import { monthEnd, monthStart, resolveMonth } from "@/lib/dates";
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

  const [accounts, categories, rows] = await Promise.all([
    getAccounts(user.householdId),
    getCategories(user.householdId),
    listTransactions(user.householdId, {
      from: monthStart(month), to: monthEnd(month),
      accountId: conta, categoryId: categoria, type: tipo, status, q,
    }),
  ]);
  const income = rows.filter((r) => r.type === "income").reduce((s, r) => s + r.amount, 0);
  const expense = rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.amount, 0);
  const filtered = Boolean(conta || categoria || tipo || status || q);

  return (
    <>
      <PageHeader title="Lançamentos">
        <MonthNav month={month} basePath="/lancamentos" params={{ conta, categoria, tipo, status, q }} />
        <NewTransactionButton>+ Novo</NewTransactionButton>
      </PageHeader>

      <form className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" action="/lancamentos">
        <input type="hidden" name="m" value={month} />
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
