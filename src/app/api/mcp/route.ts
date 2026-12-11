import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcp, origin, protectedResourceMetadata, scope, noStore } from "@/lib/mcpAuth";
import { createFinanceMcp } from "@/lib/mcpTools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin !== null && ![origin, "https://chatgpt.com", "https://chat.openai.com"].includes(requestOrigin)) {
    return new Response(null, { status: 403, headers: noStore });
  }
  try {
    const auth = await authenticateMcp(request);
    if (!auth) {
      const invalid = request.headers.has("authorization") ? 'error="invalid_token", ' : "";
      return new Response(null, {
        status: 401,
        headers: {
          ...noStore,
          "WWW-Authenticate": `Bearer ${invalid}resource_metadata="${protectedResourceMetadata}", scope="${scope}"`,
        },
      });
    }

    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { ...noStore, Allow: "POST" } });
    }
    const server = createFinanceMcp(auth.householdId);
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, headers });
    } finally {
      await server.close();
    }
  } catch {
    return new Response(null, { status: 500, headers: noStore });
  }
}

export { handle as POST, handle as GET, handle as DELETE };
