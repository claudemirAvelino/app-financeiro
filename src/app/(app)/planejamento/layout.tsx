import { PlanTabs } from "@/components/PlanTabs";
import { PageHeader } from "@/components/ui";

export default function PlanningLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PageHeader title="Planejamento" />
      <PlanTabs />
      {children}
    </>
  );
}
