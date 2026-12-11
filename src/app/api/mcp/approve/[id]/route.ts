import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { isUUID, ownedAccount, ownedCategory } from "@/lib/guards";
import { approveDraft, approvalPath, getDraft } from "@/lib/mcpDrafts";
import { noStore, oauthForm, origin } from "@/lib/mcpAuth";
import { formatMoney } from "@/lib/money";

type Context = { params: Promise<{ id: string }> };

function escape(value: string) {
  return value.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
}

function page(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width"><title>${title} · Meu Financeiro</title>
    <body><main><h1>${title}</h1>${body}</main></body></html>`, {
    status,
    headers: {
      ...noStore,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "same-origin",
      "X-Robots-Tag": "noindex",
    },
  });
}

const missing = () => page("Prévia indisponível", "<p>Abra o link usando a mesma conta que conectou o ChatGPT.</p>", 404);
const expired = () => page("Prévia expirada", "<p>Peça ao ChatGPT uma nova prévia para continuar.</p>", 410);
const unavailable = () => page("Conta ou categoria indisponível", "<p>Peça uma nova prévia com uma conta e uma categoria válidas.</p>", 409);
const approved = () => page("Lançamento gravado", '<p>Você pode voltar ao ChatGPT ou consultar seus <a href="/lancamentos">lançamentos</a>.</p>');

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!isUUID(id)) return missing();
  const user = await getUser();
  if (!user) {
    const query = new URLSearchParams({ oauthReturn: approvalPath(id) });
    return new Response(null, { status: 303, headers: { ...noStore, Location: "/login?" + query } });
  }
  const draft = await getDraft(id, { householdId: user.householdId, userId: user.id });
  if (!draft) return missing();
  if (draft.approvedAt) return approved();
  if (draft.expiresAt <= new Date()) return expired();

  const [account, category] = await Promise.all([
    ownedAccount(user.householdId, draft.accountId),
    draft.categoryId ? ownedCategory(user.householdId, draft.categoryId) : null,
  ]);
  if (!account || account.archived || (draft.categoryId && category?.kind !== draft.type)) return unavailable();
  const paid = account.type === "credit_card" || draft.paid;
  return page("Revisar lançamento do ChatGPT", `
    <p>Confira os dados antes de salvar.</p>
    <dl>
      <dt>Família</dt><dd>${escape(user.householdName)}</dd>
      <dt>Tipo</dt><dd>${draft.type === "expense" ? "Despesa" : "Receita"}</dd>
      <dt>Valor</dt><dd>${formatMoney(draft.amount)}</dd>
      <dt>Data</dt><dd>${formatDate(draft.date)}</dd>
      <dt>Descrição</dt><dd>${escape(draft.description)}</dd>
      <dt>Conta</dt><dd>${escape(account.name)}</dd>
      <dt>Categoria</dt><dd>${escape(category?.name ?? "Sem categoria")}</dd>
      <dt>Situação</dt><dd>${paid ? "Realizado" : "Pendente"}</dd>
    </dl>
    <form method="post"><input type="hidden" name="decision" value="approve"><button type="submit">Confirmar lançamento</button></form>
    <p><a href="/lancamentos">Sair sem gravar</a></p>`);
}

export async function POST(request: Request, { params }: Context) {
  if (request.headers.get("Origin") !== origin) return page("Origem inválida", "", 403);
  const { id } = await params;
  if (!isUUID(id)) return missing();
  const form = await oauthForm(request);
  if (form?.get("decision") !== "approve") return page("Confirmação inválida", "", 400);
  const user = await getUser();
  if (!user) return page("Sessão expirada", '<p><a href="/login">Entre no Meu Financeiro</a> e abra novamente a prévia.</p>', 401);

  const result = await approveDraft(id, { householdId: user.householdId, userId: user.id });
  switch (result.status) {
    case "missing": return missing();
    case "expired": return expired();
    case "unavailable": return unavailable();
    case "approved":
      revalidatePath("/", "layout");
      return new Response(null, { status: 303, headers: { ...noStore, Location: approvalPath(id) } });
  }
}
