import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys, mcpGrants } from "@/db/schema";
import { getUser } from "@/lib/auth";
import { isUUID } from "@/lib/guards";
import { clientId, origin, redirectUri, resource, requestedScope, writeGrantScope, authorizationCodeHash, random, json, noStore, oauthForm } from "@/lib/mcpAuth";

const fields = [
  "client_id", "redirect_uri", "response_type", "code_challenge_method",
  "code_challenge", "scope", "resource", "state",
];
const htmlHeaders = {
  ...noStore,
  "Content-Type": "text/html; charset=utf-8",
  // "no-referrer" faria o navegador enviar "Origin: null" no formulário, e a conferência de origem do POST falharia.
  "Referrer-Policy": "same-origin",
};

function validate(p: URLSearchParams): { problem: string } | { callback: string; challenge: string; scope: string; state: string } {
  const duplicated = fields.find(field => p.getAll(field).length > 1);
  if (duplicated) return { problem: duplicated };
  if (p.get("client_id") !== clientId) return { problem: "client_id" };
  const callback = redirectUri(p.get("redirect_uri"));
  if (!callback) return { problem: "redirect_uri" };
  if (p.get("response_type") !== "code") return { problem: "response_type" };
  if (p.get("code_challenge_method") !== "S256") return { problem: "code_challenge_method" };
  const challenge = p.get("code_challenge");
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return { problem: "code_challenge" };
  const scope = requestedScope(p.get("scope"));
  if (!scope) return { problem: "scope" };
  if ((p.get("resource") ?? resource) !== resource) return { problem: "resource" };
  const state = p.get("state");
  if (!state || state.length > 2048) return { problem: "state" };
  return { callback, challenge, scope, state };
}

function invalidRequest(stage: "authorize" | "consent", parameter: string, status = 400) {
  return json({ error: "invalid_request", stage, parameter }, status);
}

function escape(s: string) {
  return s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
}

function redirect(destination: string) {
  return new Response(null, { status: 303, headers: { ...noStore, Location: destination, "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const p = url.searchParams;
  const data = validate(p);
  if ("problem" in data) return invalidRequest("authorize", data.problem);
  const { callback } = data;
  const user = await getUser();
  if (!user) {
    const login = new URL("/login", url.origin);
    login.searchParams.set("oauthReturn", url.pathname + url.search);
    return redirect(login.pathname + login.search);
  }

  const allowsWrite = data.scope === writeGrantScope;
  const keys = await db.select({ id: apiKeys.id, name: apiKeys.name }).from(apiKeys)
    .where(and(eq(apiKeys.householdId, user.householdId), eq(apiKeys.userId, user.id)));
  const hidden = fields.filter(field => p.has(field)).map(field =>
    `<input type="hidden" name="${field}" value="${escape(p.get(field)!)}">`).join("");
  const options = keys.map(key => `<option value="${escape(key.id)}">${escape(key.name)}</option>`).join("");
  const choices = keys.length
    ? `<label>Chave dedicada <select required name="key_id"><option value="">Selecione uma chave</option>${options}</select></label>
       <p><button type="submit" name="decision" value="allow">${allowsWrite ? "Autorizar leitura e prévias" : "Autorizar leitura"}</button></p>`
    : `<p>Crie uma chave dedicada em <a href="/ajustes" target="_blank" rel="noopener noreferrer">Ajustes → Acesso para assistente</a> e recarregue esta página.</p>`;

  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>Autorizar ChatGPT</title><body><main><h1>Conectar Meu Financeiro ao ChatGPT</h1>
    <p>Família: ${escape(user.householdName)}</p>
    <p>Autoriza a leitura de dados financeiros da família. O ChatGPT poderá receber saldos, lançamentos, categorias, faturas, orçamentos e metas.</p>
    ${allowsWrite ? "<p>Permite preparar receitas e despesas. Cada gravação exige sua aprovação no Meu Financeiro.</p>" : ""}
    <p>Use uma chave dedicada a esta conexão. O valor da chave não será enviado ao ChatGPT.</p>
    <form method="post">${hidden}${choices}<button type="submit" formnovalidate name="decision" value="deny">Recusar</button></form>
    <p>Revogue a conexão excluindo a chave dedicada em Ajustes.</p></main></body></html>`, {
    headers: {
      ...htmlHeaders,
      // Chromium aplica form-action também ao redirecionamento que sucede o POST.
      "Content-Security-Policy": `default-src 'none'; form-action 'self' ${new URL(callback).origin}; frame-ancestors 'none'; base-uri 'none'`,
    },
  });
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== origin) {
    return invalidRequest("consent", "origin", 403);
  }
  const p = await oauthForm(request);
  if (!p) return invalidRequest("consent", "form");
  const data = validate(p);
  if ("problem" in data) return invalidRequest("consent", data.problem);
  const { callback, scope, challenge, state } = data;
  const user = await getUser();
  if (!user) return json({ error: "login_required" }, 401);

  const dest = new URL(callback);
  dest.searchParams.set("state", state);
  if (p.get("decision") === "deny") {
    dest.searchParams.set("error", "access_denied");
    return redirect(dest.href);
  }
  const key = p.get("key_id");
  if (p.get("decision") !== "allow") return invalidRequest("consent", "decision");
  if (!isUUID(key)) return invalidRequest("consent", "key_id");
  const [row] = await db.select({ id: apiKeys.id }).from(apiKeys)
    .where(and(eq(apiKeys.id, key), eq(apiKeys.householdId, user.householdId), eq(apiKeys.userId, user.id)));
  if (!row) return json({ error: "access_denied" }, 403);

  const code = random();
  try {
    await db.insert(mcpGrants).values({
      codeHash: authorizationCodeHash(code, callback), apiKeyId: row.id, challenge,
      scope, resource, codeExpiresAt: new Date(Date.now() + 300_000),
    });
  } catch {
    return json({ error: "temporarily_unavailable" }, 503);
  }
  dest.searchParams.set("code", code);
  return redirect(dest.href);
}
