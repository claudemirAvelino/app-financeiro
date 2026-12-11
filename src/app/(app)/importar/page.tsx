import { ImportFlow } from "@/components/ImportFlow";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Importar extrato" };

export default function ImportPage() {
  return (
    <>
      <PageHeader title="Importar extrato" />
      <p className="mb-4 max-w-2xl text-sm text-muted">
        Baixe o extrato da conta ou a fatura do cartão no app ou site do banco (formato <b>OFX</b> de preferência, ou
        CSV) e envie aqui. Você confere tudo antes de gravar; o que já foi importado não entra de novo e as categorias
        são sugeridas pelas suas regras e pelo que você já classificou.
      </p>
      <ImportFlow />
    </>
  );
}
