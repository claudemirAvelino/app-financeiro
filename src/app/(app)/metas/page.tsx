import { requireUser } from "@/lib/auth";
import { getGoals } from "@/lib/queries";
import { monthOf, todayISO } from "@/lib/dates";
import { GoalButton, GoalCard } from "@/components/Goals";
import { Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Metas" };

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = monthOf(from).split("-").map(Number);
  const [ty, tm] = monthOf(to).split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

export default async function GoalsPage() {
  const user = await requireUser();
  const goals = await getGoals(user.householdId);
  const today = todayISO();
  return (
    <>
      <PageHeader title="Metas">
        <GoalButton>+ Nova meta</GoalButton>
      </PageHeader>
      {goals.length === 0 ? (
        <Empty>Crie uma meta (reserva de emergência, viagem, entrada do carro…) e vá registrando o quanto já guardou.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {goals.map((g) => (
            <GoalCard key={g.id} goal={g} monthsLeft={g.deadline ? monthsBetween(today, g.deadline) : null} />
          ))}
        </ul>
      )}
    </>
  );
}
