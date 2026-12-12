import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getCenters, materializeRecurrences } from "@/lib/queries";
import { pluggyConfigured } from "@/lib/pluggy/client";
import { syncStaleConnections } from "@/lib/pluggy/sync";
import { todayISO } from "@/lib/dates";
import { AppDataProvider } from "@/components/AppData";
import { AppShell } from "@/components/AppShell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  await materializeRecurrences(user.householdId);
  // Depois de responder, atualiza os bancos conectados que estão há horas sem sincronizar.
  if (pluggyConfigured()) after(() => syncStaleConnections(user.householdId));
  const [accounts, categories, centers] = await Promise.all([
    getAccounts(user.householdId),
    getCategories(user.householdId),
    getCenters(user.householdId),
  ]);
  return (
    <AppDataProvider
      today={todayISO()}
      accounts={accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, archived: a.archived }))}
      categories={categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind, color: c.color }))}
      centers={centers.map((c) => ({ id: c.id, name: c.name, kind: c.kind, done: c.done }))}
    >
      <AppShell householdName={user.householdName} userName={user.name}>
        {children}
      </AppShell>
    </AppDataProvider>
  );
}
