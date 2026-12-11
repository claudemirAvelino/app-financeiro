import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys, mcpGrants, users } from "@/db/schema";
export const origin = new URL(process.env.MCP_ORIGIN ?? "https://app-financeiro-pink.vercel.app").origin;
export const resource = origin + "/api/mcp";
export const protectedResourceMetadata = origin + "/.well-known/oauth-protected-resource/api/mcp";
export const scope = "finance:read";
export const writeScope = "finance:write";
export const writeGrantScope = `${scope} ${writeScope}`;
const grantScopes = [scope, writeGrantScope];

export function requestedScope(value: string | null) {
  if (value === null) return scope;
  const normalized = value.trim().split(/[ ,\t\r\n]+/).sort().join(" ");
  if (normalized === scope) return scope;
  return normalized === writeGrantScope ? writeGrantScope : null;
}

export const clientId = process.env.MCP_CHATGPT_CLIENT_ID || "meu-financeiro-chatgpt";
const clientSecret = process.env.MCP_CHATGPT_CLIENT_SECRET;
export const tokenAuthMethods = clientSecret ? ["client_secret_basic", "client_secret_post"] : ["none"];

function safeRedirectUri(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.hash && !url.username && !url.password) return url.href;
  } catch {
    // Uma configuração inválida não autoriza redirecionamento.
  }
  return null;
}

const primaryRedirectUri = safeRedirectUri(
  process.env.MCP_CHATGPT_REDIRECT_URI || "https://chatgpt.com/connector_platform_oauth_redirect",
);
const additionalRedirectUri = safeRedirectUri(process.env.MCP_CHATGPT_WRITE_REDIRECT_URI ?? "");

export function redirectUri(value: string | null) {
  return value && (value === primaryRedirectUri || value === additionalRedirectUri) ? value : null;
}

export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const authorizationCodeHash = (code: string, callback: string) => hash(JSON.stringify([code, callback]));
export const random = () => randomBytes(32).toString("base64url");
export const noStore = { "Cache-Control": "no-store" };
export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { ...noStore, Pragma: "no-cache" } });
}

export function validTokenClient(params: URLSearchParams, authorization: string | null) {
  let id = params.get("client_id");
  let secret = params.get("client_secret");
  if (authorization) {
    const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
    if (!match || id !== null || secret !== null) return false;
    const credentials = Buffer.from(match[1], "base64").toString("utf8");
    const separator = credentials.indexOf(":");
    if (separator < 0) return false;
    try {
      id = decodeURIComponent(credentials.slice(0, separator).replace(/\+/g, " "));
      secret = decodeURIComponent(credentials.slice(separator + 1).replace(/\+/g, " "));
    } catch {
      return false;
    }
  }
  if (id !== clientId) return false;
  if (!clientSecret) return secret === null && authorization === null;
  return secret !== null && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(clientSecret)));
}

export async function oauthForm(request: Request) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  // OAuth requests here contain only short identifiers, redirect URLs and PKCE material.
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const params = new URLSearchParams(text + decoder.decode());
  return new Set(params.keys()).size === [...params.keys()].length ? params : null;
}

export async function authenticateMcp(request: Request) {
  const match = /^Bearer (mcp_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const [row] = await db.select({ householdId: apiKeys.householdId, userId: apiKeys.userId,
    grantId: mcpGrants.codeHash, grantedScope: mcpGrants.scope })
    .from(mcpGrants).innerJoin(apiKeys, eq(apiKeys.id, mcpGrants.apiKeyId))
    .innerJoin(users, and(eq(users.id, apiKeys.userId), eq(users.householdId, apiKeys.householdId)))
    .where(and(eq(mcpGrants.accessHash, hash(match[1])), gt(mcpGrants.accessExpiresAt, new Date()), inArray(mcpGrants.scope, grantScopes), eq(mcpGrants.resource, resource)));
  return row ?? null;
}
export type McpAuth = NonNullable<Awaited<ReturnType<typeof authenticateMcp>>>;

export async function exchange(code: string, verifier: string, requested: string | null, callback: string) {
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const codeMatches = eq(mcpGrants.codeHash, authorizationCodeHash(code, callback));
  // Códigos de versões anteriores só eram emitidos para o callback principal.
  const matches = callback === primaryRedirectUri ? or(codeMatches, eq(mcpGrants.codeHash, hash(code))) : codeMatches;
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(matches, eq(mcpGrants.challenge, challenge), gt(mcpGrants.codeExpiresAt, new Date()), isNull(mcpGrants.accessHash), inArray(mcpGrants.scope, requested ? [requested] : grantScopes), eq(mcpGrants.resource, resource))).returning({ grantedScope: mcpGrants.scope });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: row.grantedScope } : null;
}
export async function refreshGrant(token: string, requested: string | null) {
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(eq(mcpGrants.refreshHash, hash(token)), gt(mcpGrants.refreshExpiresAt,new Date()), inArray(mcpGrants.scope, requested ? [requested] : grantScopes), eq(mcpGrants.resource,resource))).returning({ grantedScope: mcpGrants.scope });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: row.grantedScope } : null;
}
