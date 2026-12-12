import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { importBatches } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { ImportHistory, JsonImport } from "@/components/ImportExtras";
import { ImportFlow } from "@/components/ImportFlow";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Importar extrato" };

export default async function ImportPage() {
  const user = await requireUser();
  const batches = await db.select().from(importBatches).where(eq(importBatches.householdId, user.householdId)).orderBy(desc(importBatches.createdAt)).limit(20);
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  return (
    <>
      <PageHeader title="Importar extrato" />
      <p className="mb-4 max-w-2xl text-sm text-muted">
        Baixe o extrato da conta ou a fatura do cartão no app ou site do banco (formato <b>OFX</b> de preferência, ou
        CSV) e envie aqui. Você confere tudo antes de gravar; o que já foi importado não entra de novo e as categorias
        são sugeridas pelas suas regras e pelo que você já classificou.
      </p>
      <ImportFlow />

      <h2 className="h2 mb-1 mt-8">Colar JSON de um assistente</h2>
      <p className="mb-2 max-w-2xl text-xs text-muted">
        Se um assistente leu uma fatura, um recibo ou uma planilha e devolveu os lançamentos em JSON, cole aqui. Primeiro
        o sistema confere e mostra o que seria criado; só grava quando você confirmar.
      </p>
      <JsonImport />

      {batches.length > 0 && (
        <>
          <h2 className="h2 mb-2 mt-8">Últimas importações</h2>
          <ImportHistory
            batches={batches.map((b) => ({
              id: b.id, label: b.label, when: fmt.format(b.createdAt), count: b.count,
              undone: b.undoneAt ? fmt.format(b.undoneAt) : null, undoneCount: b.undoneCount,
            }))}
          />
        </>
      )}
    </>
  );
}
