import { logout } from "@/actions/auth";
import { requireUser } from "@/lib/auth";
import { getApiKeys, getMembers, getRules } from "@/lib/queries";
import { ApiKeyManager, CategoryManager, HouseholdForm, RuleManager } from "@/components/Settings";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Ajustes" };

export default async function SettingsPage() {
  const user = await requireUser();
  const [members, rules, keys] = await Promise.all([
    getMembers(user.householdId),
    getRules(user.householdId),
    getApiKeys(user.householdId),
  ]);
  const dateFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="max-w-3xl space-y-4">
        <section className="card space-y-4">
          <h2 className="h2">Família</h2>
          <HouseholdForm name={user.householdName} />
          <div>
            <p className="label">Quem tem acesso</p>
            <ul className="text-sm">
              {members.map((m) => (
                <li key={m.id}>{m.name} <span className="text-muted">· {m.email}{m.id === user.id && " (você)"}</span></li>
              ))}
            </ul>
          </div>
          <div>
            <p className="label">Código de convite</p>
            <p className="select-all font-mono text-lg tracking-widest">{user.inviteCode}</p>
            <p className="mt-1 text-xs text-muted">
              Para dar acesso a outra pessoa, peça que ela crie uma conta em “Criar conta” informando este código. Quem
              entra com o código vê e edita tudo que está aqui.
            </p>
          </div>
        </section>

        <section className="card space-y-3">
          <h2 className="h2">Categorias</h2>
          <CategoryManager />
        </section>

        <section className="card space-y-3">
          <h2 className="h2">Regras de categorização</h2>
          <p className="text-sm text-muted">Usadas ao importar extratos para sugerir a categoria automaticamente.</p>
          <RuleManager rules={rules} />
        </section>

        <section className="card space-y-3">
          <h2 className="h2">Acesso para assistente</h2>
          <p className="text-sm text-muted">
            Uma chave permite que um assistente (como o Claude) cadastre contas, categorias e lançamentos por você. Ela
            dá acesso de escrita aos dados da família: gere só quando for usar e revogue quando não precisar mais.
          </p>
          <ApiKeyManager keys={keys.map((k) => ({ id: k.id, name: k.name, lastUsed: k.lastUsedAt ? dateFmt.format(k.lastUsedAt) : null }))} />
        </section>

        <section className="card flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">Conectado como <b>{user.name}</b> <span className="text-muted">· {user.email}</span></p>
          <form action={logout}>
            <button type="submit" className="btn">Sair</button>
          </form>
        </section>
      </div>
    </>
  );
}
