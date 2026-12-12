import { getUser } from "@/lib/auth";
import { exportBackup } from "@/lib/backup";
import { isMonth, monthEnd, monthStart, todayISO } from "@/lib/dates";
import { listTransactions } from "@/lib/queries";

const TYPE = { income: "Receita", expense: "Despesa", transfer: "Transferência" } as const;

/** Protege contra fórmulas ao abrir no Excel e escapa aspas e ponto e vírgula. */
function cell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exporta os dados de quem está logado: lançamentos em CSV ou cópia completa em JSON. */
export async function GET(request: Request) {
  const user = await getUser();
  if (!user) return new Response("Entre no Meu Financeiro para exportar.", { status: 401 });
  const q = new URL(request.url).searchParams;
  const stamp = todayISO();
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (q.get("format") === "json") {
    return new Response(JSON.stringify(await exportBackup(user.householdId)), {
      headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="meu-financeiro-${stamp}.json"` },
    });
  }
  const month = q.get("m");
  if (month && !isMonth(month)) return new Response("Mês inválido.", { status: 400 });
  const rows = await listTransactions(user.householdId, {
    ...(month ? { from: monthStart(month), to: monthEnd(month) } : {}), limit: 100_000,
  });
  const lines = [
    ["Data", "Tipo", "Descrição", "Valor", "Conta", "Conta de destino", "Categoria", "Centro ou projeto", "Situação", "Fatura", "Parcela", "Observações"].join(";"),
    ...rows.map((t) => [
      t.date, TYPE[t.type], t.description, (t.amount / 100).toFixed(2).replace(".", ","), t.accountName, t.toAccountName,
      t.categoryName, t.centerName, t.paid ? "Pago" : "Pendente", t.invoiceMonth,
      t.installmentNumber ? `${t.installmentNumber}/${t.installmentTotal}` : "", t.notes,
    ].map(cell).join(";")),
  ];
  // BOM para o Excel reconhecer os acentos.
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="lancamentos-${month ?? stamp}.csv"` },
  });
}
