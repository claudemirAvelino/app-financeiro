import { requireUser } from "@/lib/auth";
import { expensesByCategory, getBudgets, getCategories } from "@/lib/queries";
import { resolveMonth } from "@/lib/dates";
import { MonthNav } from "@/components/MonthNav";
import { BudgetForm } from "@/components/BudgetForm";
import { Money, PageHeader, Progress } from "@/components/ui";

export const metadata = { title: "Orçamento" };

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const month = resolveMonth((await searchParams).m);
  const [categories, budgets, spent] = await Promise.all([
    getCategories(user.householdId),
    getBudgets(user.householdId),
    expensesByCategory(user.householdId, month),
  ]);
  const rows = categories
    .filter((c) => c.kind === "expense")
    .map((c) => ({
      categoryId: c.id,
      name: c.name,
      color: c.color,
      limit: budgets.find((b) => b.categoryId === c.id)?.amount ?? 0,
      spent: spent.find((s) => s.categoryId === c.id)?.total ?? 0,
    }));
  const limited = rows.filter((r) => r.limit > 0);
  const totalLimit = limited.reduce((s, r) => s + r.limit, 0);
  const totalSpent = limited.reduce((s, r) => s + r.spent, 0);

  return (
    <>
      <PageHeader title="Orçamento">
        <MonthNav month={month} basePath="/orcamento" />
      </PageHeader>
      {totalLimit > 0 && (
        <section className="card mb-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span>Gasto nas categorias com limite</span>
            <span className="text-muted"><Money cents={totalSpent} className="font-semibold text-text" /> de <Money cents={totalLimit} /></span>
          </div>
          <Progress value={totalSpent} max={totalLimit} tone={totalSpent > totalLimit ? "expense" : totalSpent > totalLimit * 0.8 ? "warning" : "primary"} />
        </section>
      )}
      <p className="mb-3 text-sm text-muted">Defina quanto pretende gastar por mês em cada categoria. Deixe vazio para não limitar.</p>
      <BudgetForm key={month} rows={rows} />
    </>
  );
}
