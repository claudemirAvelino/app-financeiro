import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys, mcpGrants } from "@/db/schema";
import { getUser } from "@/lib/auth";
import { clientId, redirectUri, resource, scope, hash, random, json, noStore } from "@/lib/mcpAuth";

function valid(p: URLSearchParams) {
  return !!redirectUri() && p.get("client_id") === clientId && p.get("redirect_uri") === redirectUri() &&
    p.get("response_type") === "code" && p.get("code_challenge_method") === "S256" &&
    /^[A-Za-z0-9_-]{43}$/.test(p.get("code_challenge") ?? "") &&
    (p.get("scope") ?? scope) === scope && (p.get("resource") ?? resource) === resource &&
    !!p.get("state") && (p.get("state")?.length ?? 0) <= 2048;
}
function escape(s: string) { return s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!)); }
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  if (!valid(p)) return json({error:"invalid_request"},400);
  const user = await getUser();
  if (!user) return new Response("Entre no Meu Financeiro em outra aba e reinicie a conexão.",{status:401,headers:noStore});
  const keys = await db.select({id:apiKeys.id,name:apiKeys.name}).from(apiKeys).where(and(eq(apiKeys.householdId,user.householdId),eq(apiKeys.userId,user.id)));
  const fields = [...p.entries()].map(([k,v])=>'<input type="hidden" name="'+escape(k)+'" value="'+escape(v)+'">').join("");
  const options = keys.map(k=>'<option value="'+escape(k.id)+'">'+escape(k.name)+'</option>').join("");
  const html = '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Autorizar ChatGPT</title><body><main><h1>Conectar Meu Financeiro ao ChatGPT</h1><p>Autoriza leitura de saldos, receitas, despesas e faturas da sua família. Nenhum lançamento poderá ser alterado por esta conexão.</p><form method="post">'+fields+'<label>Chave existente <select required name="key_id">'+options+'</select></label><p><button type="submit">Autorizar leitura</button></p></form><p>Para revogar, exclua a chave selecionada nas configurações do app.</p></main></body></html>';
  return new Response(html,{headers:{...noStore,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'","Referrer-Policy":"no-referrer"}});
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"invalid_request"},403);
  const form = await request.formData();
  const p = new URLSearchParams();
  for(const [k,v] of form) if(typeof v==="string") p.append(k,v);
  if(!valid(p)) return json({error:"invalid_request"},400);
  const user = await getUser();
  if(!user) return json({error:"login_required"},401);
  const key = p.get("key_id") ?? "";
  if(!/^[0-9a-f-]{36}$/i.test(key)) return json({error:"invalid_request"},400);
  const [row] = await db.select({id:apiKeys.id}).from(apiKeys).where(and(eq(apiKeys.id,key),eq(apiKeys.householdId,user.householdId),eq(apiKeys.userId,user.id)));
  if(!row) return json({error:"access_denied"},403);
  const code=random();
  await db.insert(mcpGrants).values({codeHash:hash(code),apiKeyId:row.id,challenge:p.get("code_challenge")!,scope,resource,codeExpiresAt:new Date(Date.now()+300000)});
  const dest=new URL(redirectUri());dest.searchParams.set("code",code);dest.searchParams.set("state",p.get("state")!);
  return new Response(null,{status:303,headers:{...noStore,Location:dest.toString()}});
}
