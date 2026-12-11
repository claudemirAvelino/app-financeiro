import { origin, resource, scope, writeScope, json } from "@/lib/mcpAuth";

export function GET() {
  return json({ resource, authorization_servers: [origin], scopes_supported: [scope, writeScope], bearer_methods_supported: ["header"] });
}
