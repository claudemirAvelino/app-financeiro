import { eq } from "drizzle-orm";
import { removeSplitRule } from "@/actions/splits";
import { db } from "@/db";
import { splitRules } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getSplits } from "@/lib/queries";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { SplitPeople } from "@/components/SplitPeople";
import { Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Gastos divididos" };

export default async function SplitsPage() {
  const user = await requireUser();
  const [all, rules] = await Promise.all([
    getSplits(user.householdId),
    db.select().from(splitRules).where(eq(splitRules.householdId, user.householdId)),
  ]);
  const open = all.filter((s) => !s.paid);
  const byPerson = new Map<string, typeof all>();
  for (const s of all) byPerson.set(s.person, [...(byPerson.get(s.person) ?? []), s]);
  const people = [...byPerson.entries()]
    .map(([person, items]) => ({
      person,
      open: items.filter((i) => !i.paid).reduce((a, i) => a + i.amount, 0),
      items: items.map((i) => ({
        id: i.id,
        transactionId: i.transactionId,
        description: i.description,
        date: formatDate(i.date),
        amount: i.amount,
        total: i.total,
        paid: i.paid,
        paidAt: i.paidAt ? formatDate(i.paidAt) : null,
      })),
    }))
    .sort((a, b) => b.open - a.open || a.person.localeCompare(b.person, "pt-BR"));

  return (
    <>
      <PageHeader title="Gastos divididos" />
      <p className="mb-4 text-sm text-muted">
        A receber no total: <span className="font-semibold text-text">{formatMoney(open.reduce((a, s) => a + s.amount, 0))}</span>
        {open.length > 0 && ` · ${open.length} ${open.length === 1 ? "parte em aberto" : "partes em aberto"}`}
      </p>
      {people.length === 0 ? (
        <Empty>
          Nenhum gasto dividido ainda. Abra um lançamento de despesa em Lançamentos (ou numa fatura) e toque em “Dividir” para
          marcar com quem ele será dividido.
        </Empty>
      ) : (
        <SplitPeople people={people} />
      )}
      {rules.length > 0 && (
        <section className="mt-6">
          <h2 className="h2 mb-1">Divisões automáticas</h2>
          <p className="mb-2 text-xs text-muted">
            Todo gasto com esse texto na descrição já entra dividido. Quando chega o Pix da pessoa no valor da parte dela (até 45
            dias depois), a parte é marcada como paga e o Pix conta como reembolso, não como renda.
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface text-sm">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.pattern}</span>
                  <span className="text-xs text-muted">{(r.shareBps / 100).toLocaleString("pt-BR")}% com {r.person}</span>
                </span>
                <form action={removeSplitRule.bind(null, r.id)}>
                  <button type="submit" className="btn btn-sm text-expense">Parar de dividir</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
