import { requireUser } from "@/lib/auth";
import { getGoals } from "@/lib/queries";
import { monthOf, todayISO } from "@/lib/dates";
import { GoalButton, GoalCard } from "@/components/Goals";
import { formatMoney } from "@/lib/money";
import { Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Metas e provisões" };

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = monthOf(from).split("-").map(Number);
  const [ty, tm] = monthOf(to).split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

export default async function GoalsPage() {
  const user = await requireUser();
  const goals = await getGoals(user.householdId);
  const today = todayISO();
  const provisions = goals.filter((g) => g.kind === "provision" && g.deadline).sort((a, b) => a.deadline!.localeCompare(b.deadline!));
  const savings = goals.filter((g) => !provisions.includes(g));
  // Contribuição mensal para chegar em cada vencimento com o valor inteiro (no mínimo 1 mês).
  const monthly = provisions.reduce((s, g) => s + Math.ceil(Math.max(0, g.targetAmount - g.savedAmount) / Math.max(1, monthsBetween(today, g.deadline!))), 0);
  return (
    <>
      <PageHeader title="Metas e provisões">
        <GoalButton kind="provision" className="btn">+ Nova provisão</GoalButton>
        <GoalButton>+ Nova meta</GoalButton>
      </PageHeader>

      <h2 className="h2 mb-1">Provisões</h2>
      <p className="mb-2 text-xs text-muted">
        Despesas certas que chegam de uma vez (IPVA, IPTU, licenciamento, seguro, manutenção, presentes). Guardar um pouco
        por mês não é despesa nova: a despesa só é lançada no dia do pagamento, uma única vez.
        {provisions.length > 0 && <> Para ficar em dia com todas, guarde <b>{formatMoney(monthly)}</b> por mês.</>}
      </p>
      {provisions.length === 0 ? (
        <Empty>Nenhuma provisão. Cadastre o valor e a data do vencimento e veja quanto separar por mês.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {provisions.map((g) => (
            <GoalCard key={g.id} goal={g} monthsLeft={monthsBetween(today, g.deadline!)} />
          ))}
        </ul>
      )}

      <h2 className="h2 mb-2 mt-8">Metas</h2>
      {savings.length === 0 ? (
        <Empty>Crie uma meta (reserva de emergência, viagem, entrada do carro…) e vá registrando o quanto já guardou.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {savings.map((g) => (
            <GoalCard key={g.id} goal={g} monthsLeft={g.deadline ? monthsBetween(today, g.deadline) : null} />
          ))}
        </ul>
      )}
    </>
  );
}
