import { redirectUri, resource, requestedScope, exchange, refreshGrant, json, oauthForm, validTokenClient, noStore } from "@/lib/mcpAuth";

export async function POST(request: Request) {
  const p = await oauthForm(request);
  if (!p) return json({ error: "invalid_request" }, 400);
  if (!validTokenClient(p, request.headers.get("authorization"))) {
    if (request.headers.has("authorization")) {
      return Response.json({ error: "invalid_client" }, {
        status: 401, headers: { ...noStore, Pragma: "no-cache", "WWW-Authenticate": 'Basic realm="OAuth"' },
      });
    }
    return json({ error: "invalid_client" }, 400);
  }
  if (p.has("resource") && p.get("resource") !== resource) return json({ error: "invalid_target" }, 400);
  const requested = p.has("scope") ? requestedScope(p.get("scope")) : null;
  if (p.has("scope") && !requested) return json({ error: "invalid_scope" }, 400);

  let result;
  try {
    switch (p.get("grant_type")) {
      case "authorization_code": {
        const code = p.get("code") ?? "";
        const verifier = p.get("code_verifier") ?? "";
        const callback = redirectUri(p.get("redirect_uri"));
        if (!callback || !/^[A-Za-z0-9_-]{43}$/.test(code) ||
            !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
          return json({ error: "invalid_grant" }, 400);
        }
        result = await exchange(code, verifier, requested, callback);
        break;
      }
      case "refresh_token": {
        const token = p.get("refresh_token") ?? "";
        if (!/^mcp_[A-Za-z0-9_-]{43}$/.test(token)) return json({ error: "invalid_grant" }, 400);
        result = await refreshGrant(token, requested);
        break;
      }
      default:
        return json({ error: "unsupported_grant_type" }, 400);
    }
  } catch {
    return json({ error: "temporarily_unavailable" }, 503);
  }
  return result ? json(result) : json({ error: "invalid_grant" }, 400);
}
