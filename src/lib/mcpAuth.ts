import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys, mcpGrants } from "@/db/schema";
export const origin = "https://app-financeiro-pink.vercel.app";
export const resource = origin + "/api/mcp";
export const scope = "finance:read";
export const clientId = "meu-financeiro-chatgpt";
export const redirectUri = () => process.env.MCP_CHATGPT_REDIRECT_URI ?? "";
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const random = () => randomBytes(32).toString("base64url");
export const noStore = { "Cache-Control": "no-store" };
export function json(data: unknown, status = 200) { return Response.json(data, { status, headers: noStore }); }
export async function authenticateMcp(request: Request) {
  const match = /^Bearer (mcp_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const [row] = await db.select({ householdId: apiKeys.householdId, userId: apiKeys.userId })
    .from(mcpGrants).innerJoin(apiKeys, eq(apiKeys.id, mcpGrants.apiKeyId))
    .where(and(eq(mcpGrants.accessHash, hash(match[1])), gt(mcpGrants.accessExpiresAt, new Date()), eq(mcpGrants.scope, scope), eq(mcpGrants.resource, resource)));
  return row ?? null;
}
export async function exchange(code: string, verifier: string) {
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(eq(mcpGrants.codeHash, hash(code)), eq(mcpGrants.challenge, challenge), gt(mcpGrants.codeExpiresAt, new Date()), isNull(mcpGrants.accessHash), eq(mcpGrants.resource, resource))).returning({ codeHash: mcpGrants.codeHash });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope } : null;
}
export async function refreshGrant(token: string) {
  const access = "mcp_" + random(), refresh = "mcp_" + random();
  const [row] = await db.update(mcpGrants).set({ accessHash: hash(access), accessExpiresAt: new Date(Date.now()+3600000), refreshHash: hash(refresh), refreshExpiresAt: new Date(Date.now()+30*86400000) })
    .where(and(eq(mcpGrants.refreshHash, hash(token)), gt(mcpGrants.refreshExpiresAt,new Date()), eq(mcpGrants.resource,resource))).returning({ codeHash: mcpGrants.codeHash });
  return row ? { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope } : null;
}
