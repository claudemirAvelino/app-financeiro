import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import postgres from "postgres";
import { z } from "zod";

const database = new URL(process.env.DATABASE_URL ?? "postgres://localhost/postgres");
const app = new URL(process.env.MCP_ORIGIN ?? "http://127.0.0.1:3004");
const loopback = ["localhost", "127.0.0.1", "[::1]"];
assert.ok(loopback.includes(database.hostname) && database.pathname.startsWith("/financeiro_test"));
assert.ok(loopback.includes(app.hostname));
const callback = process.env.MCP_CHATGPT_REDIRECT_URI ?? "https://chatgpt.com/connector_platform_oauth_redirect";
const writeCallback = process.env.MCP_CHATGPT_WRITE_REDIRECT_URI || callback;
const clientId = process.env.MCP_CHATGPT_CLIENT_ID || "meu-financeiro-chatgpt";
const clientSecret = process.env.MCP_CHATGPT_CLIENT_SECRET;
const resource = new URL("/api/mcp", app);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const opaque = () => randomBytes(32).toString("base64url");

test("MCP protege leitura, escrita com aprovação, isolamento, rotação e revogação", async () => {
  const sql = postgres(database.toString());
  const owner = { family: randomUUID(), user: randomUUID(), key: randomUUID(), session: opaque() };
  const other = { family: randomUUID(), user: randomUUID(), key: randomUUID(), session: opaque() };
  const accountA = randomUUID();
  const accountB = randomUUID();
  const verifier = opaque();
  const client = new Client({ name: "teste-meu-financeiro", version: "1.0.0" });
  const writer = new Client({ name: "teste-escrita", version: "1.0.0" });
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: callback, response_type: "code",
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state: "estado-de-teste", scope: "finance:read", resource: resource.href,
  });

  const authorize = new URL("/api/oauth/authorize", app);
  authorize.search = params.toString();
  const cookie = "fin_session=" + owner.session;
  const authorizePost = (body: URLSearchParams, origin = app.origin) =>
    fetch(authorize, { method: "POST", body, redirect: "manual", headers: { cookie, Origin: origin } });
  const tokenPost = (payload: Record<string, string>, method: "post" | "basic" = "post") => {
    const headers = new Headers();
    const body = new URLSearchParams(payload);
    if (method === "basic" && clientSecret) {
      headers.set("Authorization", "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"));
    } else {
      body.set("client_id", clientId);
      if (clientSecret) body.set("client_secret", clientSecret);
    }
    return fetch(new URL("/api/oauth/token", app), { method: "POST", body, headers });
  };

  try {
    await sql.begin(async tx => {
      for (const item of [owner, other]) {
        await tx`insert into households (id,name,invite_code) values (${item.family},'Teste MCP',${randomUUID()})`;
        await tx`insert into users (id,household_id,email,name,password_hash)
          values (${item.user},${item.family},${item.user + "@example.test"},'Teste','fixture')`;
        await tx`insert into api_keys (id,household_id,user_id,name,key_hash)
          values (${item.key},${item.family},${item.user},'Chave de teste',${hash(opaque())})`;
        await tx`insert into sessions (id,user_id,expires_at) values (${hash(item.session)},${item.user},now()+interval '1 hour')`;
      }
      await tx`insert into accounts (id,household_id,name,type)
        values (${accountA},${owner.family},'Conta autorizada','cash'),(${accountB},${other.family},'Outra família','cash')`;
      await tx`insert into transactions (household_id,account_id,type,amount,date,description,paid)
        values (${owner.family},${accountA},'expense',1234,'2026-04-12','Compra fictícia',true),
          (${owner.family},${accountA},'income',2000,'2026-04-11','Entrada fictícia',false),
          (${other.family},${accountB},'expense',9900,'2026-04-12','Outro lançamento',true)`;
    });

    const denied = await fetch(resource);
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get("WWW-Authenticate") ?? "", /resource_metadata=.*finance:read/);
    const meta = await fetch(new URL("/.well-known/oauth-protected-resource/api/mcp", app));
    assert.equal(meta.status, 200);
    assert.equal((await meta.json()).resource, resource.href);
    const issuer = await fetch(new URL("/.well-known/oauth-authorization-server", app));
    assert.equal(issuer.status, 200);
    const metadata = await issuer.json();
    assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(metadata.token_endpoint_auth_methods_supported,
      clientSecret ? ["client_secret_basic", "client_secret_post"] : ["none"]);

    const signIn = await fetch(authorize, { redirect: "manual" });
    assert.equal(signIn.status, 303);
    assert.equal(new URL(signIn.headers.get("Location")!, app).searchParams.get("oauthReturn"), authorize.pathname + authorize.search);
    const consent = await fetch(authorize, { headers: { cookie } });
    assert.equal(consent.status, 200);
    assert.equal(consent.headers.get("Referrer-Policy"), "same-origin");
    assert.ok(consent.headers.get("Content-Security-Policy")?.includes(`form-action 'self' ${new URL(callback).origin};`));
    assert.match(await consent.text(), /Autorizar leitura/);
    const offsite = new URL(authorize);
    offsite.searchParams.set("redirect_uri", "https://wrong.example.test/callback");
    const wrongCallback = await fetch(offsite, { headers: { cookie }, redirect: "manual" });
    assert.equal(wrongCallback.status, 400);
    assert.deepEqual(await wrongCallback.json(), { error: "invalid_request", stage: "authorize", parameter: "redirect_uri" });
    const unknownScope = new URL(authorize);
    unknownScope.searchParams.set("scope", "finance:read finance:delete");
    const invalidScope = await fetch(unknownScope);
    assert.equal(invalidScope.status, 400);
    assert.deepEqual(await invalidScope.json(), { error: "invalid_request", stage: "authorize", parameter: "scope" });

    const form = new URLSearchParams(params);
    form.set("decision", "allow");
    form.set("key_id", other.key);
    assert.equal((await authorizePost(form)).status, 403);
    form.set("key_id", owner.key);
    assert.equal((await authorizePost(form, "https://wrong.example.test")).status, 403);
    assert.equal((await authorizePost(form, "null")).status, 403);
    const approved = await authorizePost(form);
    assert.equal(approved.status, 303);
    const redirect = new URL(approved.headers.get("Location")!);
    assert.equal(redirect.searchParams.get("state"), "estado-de-teste");
    const code = redirect.searchParams.get("code");
    assert.ok(code);

    const exchange = { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback, resource: resource.href };
    assert.equal((await tokenPost({ ...exchange, code_verifier: opaque() })).status, 400);
    assert.equal((await tokenPost({ ...exchange, resource: "https://wrong.example.test/api/mcp" })).status, 400);
    assert.equal((await tokenPost({ ...exchange, scope: "finance:write" })).status, 400);
    const attempts = await Promise.all([tokenPost(exchange), tokenPost(exchange, "basic")]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
    const issued = await attempts.find(result => result.ok)!.json();
    assert.equal(issued.scope, "finance:read");

    const transport = new StreamableHTTPClientTransport(resource, {
      requestInit: { headers: { Authorization: "Bearer " + issued.access_token } },
    });
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["finance_context", "finance_month", "finance_period", "finance_transactions"]);
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint));
    const context = await client.callTool({ name: "finance_context" });
    const { accounts } = z.object({ accounts: z.array(z.object({ name: z.string() })) }).parse(context.structuredContent);
    assert.deepEqual(accounts.map(a => a.name), ["Conta autorizada"]);
    const args = { from: "2026-04-01", to: "2026-04-30" };
    const summary = await client.callTool({ name: "finance_period", arguments: args });
    assert.equal(z.object({ netCents: z.number() }).parse(summary.structuredContent).netCents, 766);
    const wrongFamily = await client.callTool({ name: "finance_transactions", arguments: { ...args, accountId: accountB } });
    assert.deepEqual(z.object({ transactions: z.array(z.unknown()) }).parse(wrongFamily.structuredContent).transactions, []);
    const invalid = await client.callTool({ name: "finance_period", arguments: { from: args.to, to: args.from } });
    assert.equal(invalid.isError, true);
    const header = { Authorization: "Bearer " + issued.access_token };
    assert.equal((await fetch(resource, { headers: { ...header, Origin: "https://wrong.example.test" } })).status, 403);
    assert.equal((await fetch(resource, { headers: header })).status, 405);
    await sql`update mcp_grants set access_expires_at=now()-interval '1 minute' where code_hash=${hash(JSON.stringify([code, callback]))}`;
    assert.equal((await fetch(resource, { headers: header })).status, 401);

    const refresh = { grant_type: "refresh_token", refresh_token: issued.refresh_token, resource: resource.href };
    const refreshed = await tokenPost(refresh, "basic");
    assert.equal(refreshed.status, 200);
    assert.equal((await tokenPost(refresh)).status, 400);
    const rotated = await refreshed.json();
    const rotatedHeader = { Authorization: "Bearer " + rotated.access_token };
    assert.equal((await fetch(resource, { headers: rotatedHeader })).status, 405);
    // Um grant de leitura não pode adquirir escrita por refresh.
    assert.equal((await tokenPost({ ...refresh, refresh_token: rotated.refresh_token, scope: "finance:read finance:write" })).status, 400);
    const writeForm = new URLSearchParams(form);
    writeForm.set("scope", "finance:read, finance:write");
    writeForm.set("redirect_uri", writeCallback);
    const writeConsent = await authorizePost(writeForm);
    assert.equal(writeConsent.status, 303);
    const writeCode = new URL(writeConsent.headers.get("Location")!).searchParams.get("code");
    assert.ok(writeCode);
    if (writeCallback !== callback) {
      assert.equal((await tokenPost({ ...exchange, code: writeCode })).status, 400);
    }
    const writeResponse = await tokenPost({ ...exchange, code: writeCode, redirect_uri: writeCallback });
    assert.equal(writeResponse.status, 200);
    const writeToken = await writeResponse.json();
    assert.equal(writeToken.scope, "finance:read finance:write");
    await writer.connect(new StreamableHTTPClientTransport(resource, {
      requestInit: { headers: { Authorization: "Bearer " + writeToken.access_token } },
    }));
    assert.ok((await writer.listTools()).tools.some(tool => tool.name === "finance_prepare_transaction"));

    const transaction = {
      reference: "despesa-de-teste", accountId: accountA, type: "expense",
      amountCents: 8500, date: "2026-04-15", description: "Compra via MCP", paid: true,
    };
    const prepare = async (arguments_: typeof transaction) =>
      writer.callTool({ name: "finance_prepare_transaction", arguments: arguments_ });
    const created = z.object({ id: z.uuid(), status: z.literal("pending"), approvalUrl: z.url() })
      .parse((await prepare(transaction)).structuredContent);
    assert.equal(z.object({ id: z.uuid() }).parse((await prepare(transaction)).structuredContent).id, created.id);
    assert.equal((await prepare({ ...transaction, amountCents: 8501 })).isError, true);
    assert.equal((await prepare({ ...transaction, accountId: accountB })).isError, true);

    const [before] = await sql`select count(*)::int as total from transactions where household_id=${owner.family}`;
    assert.equal(before.total, 2);
    const approve = (session: string, origin = app.origin) => fetch(created.approvalUrl, {
      method: "POST", body: new URLSearchParams({ decision: "approve" }), redirect: "manual",
      headers: { cookie: "fin_session=" + session, Origin: origin },
    });
    assert.equal((await fetch(created.approvalUrl, { redirect: "manual" })).status, 303);
    assert.equal((await approve(other.session)).status, 404);
    assert.equal((await approve(owner.session, "https://wrong.example.test")).status, 403);
    const preview = await fetch(created.approvalUrl, { headers: { cookie } });
    assert.match(await preview.text(), /Compra via MCP/);
    const confirmations = await Promise.all([approve(owner.session), approve(owner.session)]);
    assert.deepEqual(confirmations.map(response => response.status), [303, 303]);
    const status = await writer.callTool({ name: "finance_transaction_status", arguments: { id: created.id } });
    const saved = z.object({ status: z.literal("approved"), transactionId: z.uuid() }).parse(status.structuredContent);
    const [entry] = await sql`select amount, created_by from transactions where id=${saved.transactionId}`;
    assert.equal(entry.amount, 8500);
    assert.equal(entry.created_by, owner.user);
    const [after] = await sql`select count(*)::int as total from transactions where household_id=${owner.family}`;
    assert.equal(after.total, 3);

    const stale = z.object({ id: z.uuid(), approvalUrl: z.url() }).parse(
      (await prepare({ ...transaction, reference: "previa-expirada" })).structuredContent,
    );
    await sql`update mcp_transaction_drafts set expires_at=now()-interval '1 minute' where id=${stale.id}`;
    const expiredApproval = await fetch(stale.approvalUrl, {
      method: "POST", body: new URLSearchParams({ decision: "approve" }), redirect: "manual",
      headers: { cookie, Origin: app.origin },
    });
    assert.equal(expiredApproval.status, 410);

    const revoked = z.object({ approvalUrl: z.url() }).parse(
      (await prepare({ ...transaction, reference: "pendente-ao-revogar" })).structuredContent,
    );
    await sql`delete from api_keys where id=${owner.key}`;
    assert.equal((await fetch(resource, { headers: rotatedHeader })).status, 401);
    assert.equal((await fetch(revoked.approvalUrl, { headers: { cookie } })).status, 404);
    assert.equal((await tokenPost({ ...refresh, refresh_token: rotated.refresh_token })).status, 400);
  } finally {
    await Promise.all([client.close(), writer.close()]);
    try {
      await sql`delete from households where id in (${owner.family},${other.family})`;
    } finally {
      await sql.end();
    }
  }
});
