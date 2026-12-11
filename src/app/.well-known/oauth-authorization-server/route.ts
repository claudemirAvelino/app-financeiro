import { origin, scope, writeScope, json, tokenAuthMethods } from "@/lib/mcpAuth";

export function GET() {
  return json({
    issuer: origin,
    authorization_endpoint: origin + "/api/oauth/authorize",
    token_endpoint: origin + "/api/oauth/token",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: tokenAuthMethods,
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [scope, writeScope],
  });
}
