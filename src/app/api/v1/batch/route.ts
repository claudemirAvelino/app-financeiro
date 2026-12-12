import { revalidatePath } from "next/cache";
import { authenticateApi, denied } from "@/lib/apiAuth";
import { batchBodySchema, batchIssue, runBatch } from "@/lib/batch";

/** Cadastra contas, categorias, regras e lançamentos em lote. Cada item é independente. */
export async function POST(request: Request) {
  const auth = await authenticateApi(request, "write");
  if (!auth) return denied(request);

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const body = batchBodySchema.safeParse(json);
  if (!body.success) return Response.json({ error: batchIssue(body.error) }, { status: 400 });
  // ?dryRun=1 valida tudo e não grava nada.
  const dryRun = ["1", "true"].includes(new URL(request.url).searchParams.get("dryRun") ?? "");
  const out = await runBatch(auth.householdId, auth.userId, body.data, { dryRun });
  if (!dryRun) revalidatePath("/", "layout");
  return Response.json(dryRun ? { dryRun: true, ...out } : out);
}
