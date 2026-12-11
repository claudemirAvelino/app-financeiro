import { origin, resource, scope, json } from "@/lib/mcpAuth";

export function GET() {
  return json({ resource, authorization_servers: [origin], scopes_supported: [scope], bearer_methods_supported: ["header"] });
}
