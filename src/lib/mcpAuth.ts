import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys, mcpGrants, users } from "@/db/schema";
export const origin = new URL(process.env.MCP_ORIGIN ?? "https://app-financeiro-pink.vercel.app").origin;
export const resource = origin + "/api/mcp";
export const protectedResourceMetadata = origin + "/.well-known/oauth-protected-resource/api/mcp";
export const scope = "finance:read";
export const clientId = process.env.MCP_CHATGPT_CLIENT_ID || "meu-financeiro-chatgpt";
const clientSecret = process.env.MCP_CHATGPT_CLIENT_SECRET;
export const tokenAuthMethods = clientSecret ? ["client_secret_basic", "client_secret_post"] : ["none"];

export function redirectUri() {
  try {
    const configured = new URL(process.env.MCP_CHATGPT_REDIRECT_URI || "https://chatgpt.com/connector_platform_oauth_redirect");
    if (configured.protocol === "https:" && !configured.hash && !configured.username && !configured.password) {
      return configured.href;
    }
  } catch {
    // Uma configuração inválida desabilita o consentimento.
  }
  return null;
}

export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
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
  const [row] = await db.select({ householdId: apiKeys.householdId, userId: apiKeys.userId })
    .from(mcpGrants).innerJoin(apiKeys, eq(apiKeys.id, mcpGrants.apiKeyId))
    .innerJoin(users, and(eq(users.id, apiKeys.userId), eq(users.householdId, apiKeys.householdId)))
    .where(and(eq(mcpGrants.accessHash, hash(match[1])), gt(mcpGrants.accessExpiresAt, new Date()), eq(mcpGrants.scope, scope), eq(mcpGrants.resource, resource)));
  return row ?? null;
}
export async function exchange(code: string, verifier: string) {
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(eq(mcpGrants.codeHash, hash(code)), eq(mcpGrants.challenge, challenge), gt(mcpGrants.codeExpiresAt, new Date()), isNull(mcpGrants.accessHash), eq(mcpGrants.scope, scope), eq(mcpGrants.resource, resource))).returning({ codeHash: mcpGrants.codeHash });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope } : null;
}
export async function refreshGrant(token: string) {
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(eq(mcpGrants.refreshHash, hash(token)), gt(mcpGrants.refreshExpiresAt,new Date()), eq(mcpGrants.scope, scope), eq(mcpGrants.resource,resource))).returning({ codeHash: mcpGrants.codeHash });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope } : null;
}
