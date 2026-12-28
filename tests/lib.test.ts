import test from "node:test";
import assert from "node:assert/strict";
import { parseMoney, splitInstallments, centsToInput } from "../src/lib/money";
import { addMonths, addMonthsToMonth, monthEnd, isISODate, addDays } from "../src/lib/dates";
import { invoiceMonthFor, invoiceDueDate } from "../src/lib/cards";
import { occurrencesBetween } from "../src/lib/recurrence";
import { parseOFX } from "../src/lib/import/ofx";
import { parseCSV } from "../src/lib/import/csv";
import { decodeBankFile, looksLikeInstallment } from "../src/lib/import";
import { pickSettlement } from "../src/lib/settleMatch";
import { pairOwnTransfers } from "../src/lib/ownTransfers";
import { investmentMove, isCashType, netWorth } from "../src/lib/accountTypes";
import { classifyExpense, installmentPlans, monthlyBreakdown, parseInstallment, project, type PlanRecurrence, type PlanTx } from "../src/lib/planning";

test("parseMoney", () => {
  assert.equal(parseMoney("1.234,56"), 123456);
  assert.equal(parseMoney("1234.56"), 123456);
  assert.equal(parseMoney("1,234.56"), 123456);
  assert.equal(parseMoney("-R$ 12,00"), -1200);
  assert.equal(parseMoney("R$ -12,00"), -1200);
  assert.equal(parseMoney("(12,00)"), -1200);
  assert.equal(parseMoney("50"), 5000);
  assert.equal(parseMoney("1.234"), 123400);
  assert.equal(parseMoney("12.5"), 1250);
  assert.equal(parseMoney("-150.00"), -15000);
  assert.equal(parseMoney("0,1"), 10);
  assert.equal(parseMoney("19,99"), 1999);
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney("abc"), null);
  assert.equal(centsToInput(123456), "1234,56");
});

test("splitInstallments soma o total", () => {
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(splitInstallments(9000, 3), [3000, 3000, 3000]);
});

test("datas", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(addMonthsToMonth("2026-01", -1), "2025-12");
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.ok(isISODate("2026-02-28"));
  assert.ok(!isISODate("2026-02-30"));
});

test("fatura do cartão", () => {
  // fecha dia 3, vence dia 10 (mesmo mês)
  assert.equal(invoiceMonthFor("2026-12-02", 3, 10), "2026-12");
  assert.equal(invoiceMonthFor("2026-12-03", 3, 10), "2027-01");
  // fecha dia 25, vence dia 5 (mês seguinte)
  assert.equal(invoiceMonthFor("2026-12-24", 25, 5), "2027-01");
  assert.equal(invoiceMonthFor("2026-12-25", 25, 5), "2027-02");
  assert.equal(invoiceDueDate("2027-02", 31), "2027-02-28");
});

test("recorrência", () => {
  assert.deepEqual(occurrencesBetween("2026-01-31", "monthly", "2026-01-31", "2026-04-30"), [
    "2026-02-28", "2026-03-31", "2026-04-30",
  ]);
  assert.deepEqual(occurrencesBetween("2026-12-01", "weekly", null, "2026-12-15"), [
    "2026-12-01", "2026-12-08", "2026-12-15",
  ]);
});

test("OFX em SGML sem fechamento de tags", () => {
  const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261203120000[-3:BRT]
<TRNAMT>-45.90
<FITID>abc123
<MEMO>PADARIA P&amp;O
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261205<TRNAMT>3500,00<FITID>abc124<NAME>SALARIO</NAME><MEMO>EMPRESA X</MEMO></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const { rows, skipped } = parseOFX(ofx);
  assert.equal(skipped, 0);
  assert.deepEqual(rows, [
    { date: "2026-12-03", description: "PADARIA P&O", amount: -4590, externalId: "abc123" },
    { date: "2026-12-05", description: "SALARIO - EMPRESA X", amount: 350000, externalId: "abc124" },
  ]);
});

test("CSV com ponto e vírgula e valores pt-BR", () => {
  const csv = `Extrato da conta\nData;Histórico;Valor\n03/12/2026;"Mercado; filial 2";-1.234,56\n05/12/2026;Pix recebido;200,00\nSaldo;;\n`;
  const { rows, skipped } = parseCSV(csv);
  assert.equal(skipped, 1);
  assert.deepEqual(rows, [
    { date: "2026-12-03", description: "Mercado; filial 2", amount: -123456 },
    { date: "2026-12-05", description: "Pix recebido", amount: 20000 },
  ]);
});

test("CSV com vírgula (fatura) e colunas de crédito/débito", () => {
  const a = parseCSV(`date,title,amount\n2026-12-01,Uber,23.90\n`);
  assert.deepEqual(a.rows, [{ date: "2026-12-01", description: "Uber", amount: 2390 }]);
  const b = parseCSV(`Data,Descrição,Crédito,Débito\n01/12/26,Aluguel,,"1.500,00"\n02/12/26,Salário,"5.000,00",\n`);
  assert.deepEqual(b.rows.map((r) => r.amount), [-150000, 500000]);
  assert.throws(() => parseCSV("a,b\n1,2\n"));
});

test("decodifica Windows-1252", () => {
  assert.equal(decodeBankFile(new Uint8Array([0x63, 0x72, 0xe9, 0x64, 0x69, 0x74, 0x6f])), "crédito");
});

// ---------- Open Finance (Pluggy) ----------
import { mapAccount, mapTransaction, txDate } from "../src/lib/pluggy/map";
import type { PluggyAccount, PluggyTransaction } from "../src/lib/pluggy/client";

const ptx = (o: Partial<PluggyTransaction>): PluggyTransaction => ({
  id: "t1", accountId: "a1", date: "2026-12-05T15:00:00.000Z", description: "Mercado", type: "DEBIT",
  amount: 123.45, amountInAccountCurrency: null, currencyCode: "BRL", creditCardMetadata: null, ...o,
});
const checking = { type: "checking" as const, closingDay: null, dueDay: null };
const card = { type: "credit_card" as const, closingDay: 25, dueDay: 5 };

test("pluggy: data do lançamento no fuso de São Paulo", () => {
  assert.equal(txDate("2026-12-05T00:00:00.000Z"), "2026-12-05");
  assert.equal(txDate("2026-12-05T02:30:00.000Z"), "2026-12-04");
  assert.equal(txDate("2026-12-05T03:00:00.000Z"), "2026-12-05");
  assert.equal(txDate("2026-12-05"), "2026-12-05");
});

test("pluggy: lançamento de conta corrente", () => {
  const out = mapTransaction(ptx({}), checking)!;
  assert.deepEqual([out.type, out.amount, out.date, out.invoiceMonth, out.importHash], ["expense", 12345, "2026-12-05", null, "pluggy:t1"]);
  assert.equal(mapTransaction(ptx({ type: "CREDIT", amount: 10.1 }), checking)!.type, "income");
  assert.equal(mapTransaction(ptx({ amount: -50 }), checking)!.amount, 5000);
  assert.equal(mapTransaction(ptx({ status: "PENDING" }), checking), null);
  assert.equal(mapTransaction(ptx({ amount: 0 }), checking), null);
});

test("pluggy: cartão — fatura, parcela, moeda estrangeira e pagamento", () => {
  const compra = mapTransaction(ptx({ date: "2026-12-10T15:00:00.000Z", creditCardMetadata: { installmentNumber: 2, totalInstallments: 10 } }), card)!;
  assert.equal(compra.invoiceMonth, "2027-01");
  assert.equal(compra.description, "Mercado (2/10)");
  assert.equal(compra.cardPayment, false);
  const usd = mapTransaction(ptx({ amount: 10, currencyCode: "USD", amountInAccountCurrency: 55.2 }), card)!;
  assert.equal(usd.amount, 5520);
  // Pagamento em 03/12 quita a fatura que vence em 05/12 (fechada em 25/11), não a de janeiro.
  const pg = mapTransaction(ptx({ id: "p1", type: "CREDIT", amount: -800, date: "2026-12-03T15:00:00.000Z", description: "Pagamento recebido" }), card)!;
  assert.deepEqual([pg.cardPayment, pg.invoiceMonth, pg.importHash, pg.type], [true, "2026-12", "pluggy:pay:p1", "income"]);
  const aberta = mapTransaction(ptx({ id: "f1", status: "PENDING", date: "2027-03-10T15:00:00.000Z" }), card)!;
  assert.deepEqual([aberta.importHash, aberta.invoiceMonth], ["pluggy:pend:f1", "2027-04"]);
  const estorno = mapTransaction(ptx({ type: "CREDIT", description: "Estorno loja" }), card)!;
  assert.equal(estorno.cardPayment, false);
});

test("pluggy: conta e cartão viram contas do app", () => {
  const base: PluggyAccount = { id: "a", itemId: "i", type: "BANK", subtype: "CHECKING_ACCOUNT", number: "1", balance: 10, name: "Conta Corrente", marketingName: null, currencyCode: "BRL", creditData: null };
  assert.deepEqual(mapAccount(base, "Itaú"), { name: "Itaú · Conta Corrente", type: "checking", closingDay: null, dueDay: null, creditLimit: null });
  assert.equal(mapAccount({ ...base, subtype: "SAVINGS_ACCOUNT" }, "Itaú").type, "savings");
  const c = mapAccount({ ...base, type: "CREDIT", subtype: "CREDIT_CARD", name: "Nubank Platinum", creditData: { balanceCloseDate: "2026-12-25T00:00:00.000Z", balanceDueDate: "2027-01-05T00:00:00.000Z", creditLimit: 5000 } }, "Nubank");
  assert.deepEqual(c, { name: "Nubank Platinum", type: "credit_card", closingDay: 25, dueDay: 5, creditLimit: 500000 });
});

import { createHmac } from "node:crypto";
import { validPluggySignature } from "../src/lib/pluggy/webhook";

test("pluggy: assinatura do webhook", () => {
  const body = '{"event":"item/updated","itemId":"x"}';
  const now = 1_800_000_000_000;
  const t = String(now / 1000);
  const v1 = createHmac("sha256", "whsec_abc").update(`${t}.`).update(body).digest("hex");
  assert.equal(validPluggySignature(body, `t=${t},v1=${v1}`, "whsec_abc", now), true);
  assert.equal(validPluggySignature(body + " ", `t=${t},v1=${v1}`, "whsec_abc", now), false);
  assert.equal(validPluggySignature(body, `t=${t},v1=${v1}`, "whsec_outro", now), false);
  assert.equal(validPluggySignature(body, `t=${t},v1=${v1}`, "whsec_abc", now + 301_000), false);
  assert.equal(validPluggySignature(body, null, "whsec_abc", now), false);
  assert.equal(validPluggySignature(body, "v1=zz", "whsec_abc", now), false);
});

import { billForPayment, billRefs } from "../src/lib/pluggy/map";

test("pluggy: fatura informada pelo banco vale mais que o cálculo", () => {
  const bills = billRefs([
    { id: "b-nov", dueDate: "2026-11-10T00:00:00.000Z" },
    { id: "b-dez", dueDate: "2026-12-10T00:00:00.000Z" },
  ]);
  const naFatura = mapTransaction(ptx({ date: "2026-10-28T15:00:00.000Z", creditCardMetadata: { billId: "b-dez" } }), card, bills)!;
  assert.equal(naFatura.invoiceMonth, "2026-12");
  const semFatura = mapTransaction(ptx({ date: "2026-12-10T15:00:00.000Z" }), card, bills)!;
  assert.equal(semFatura.invoiceMonth, "2027-01");
  // Compra pendente feita antes do fechamento calculado, mas fora da fatura já fechada: vai para a próxima.
  const sobra = mapTransaction(ptx({ status: "PENDING", date: "2026-11-20T15:00:00.000Z" }), card, bills)!;
  assert.equal(sobra.invoiceMonth, "2027-01");
  assert.equal(billForPayment("2026-11-05", bills), "2026-11");
  assert.equal(billForPayment("2026-12-12", bills), "2026-12");
  assert.equal(billForPayment("2026-08-01", bills), null);
  const pg = mapTransaction(ptx({ id: "p2", type: "CREDIT", date: "2026-11-05T15:00:00.000Z", description: "Pagamento recebido" }), card, bills)!;
  assert.equal(pg.invoiceMonth, "2026-11");
});

test("baixa automática: escolhe o lançamento do banco que quita a previsão", () => {
  const salario = { amount: 417100, date: "2026-11-30", categoryId: "sal" };
  const banco = [
    { id: "a", amount: 513985, date: "2026-11-13", categoryId: "sal" },
    { id: "b", amount: 125611, date: "2026-11-30", categoryId: "sal" },
    { id: "c", amount: 417466, date: "2026-11-30", categoryId: "sal" },
  ];
  assert.equal(pickSettlement(salario, banco)?.id, "c");
  // Sem categoria em comum só vale valor praticamente igual.
  const emprestimo = { amount: 130621, date: "2026-12-15", categoryId: "emp" };
  assert.equal(pickSettlement(emprestimo, [{ id: "x", amount: 130621, date: "2026-12-16", categoryId: null }])?.id, "x");
  assert.equal(pickSettlement(emprestimo, [{ id: "y", amount: 120000, date: "2026-12-15", categoryId: null }]), null);
  // Fora da janela de dias não quita.
  assert.equal(pickSettlement(emprestimo, [{ id: "z", amount: 130621, date: "2026-12-28", categoryId: "emp" }]), null);
});

test("transferências entre contas próprias", () => {
  const m = (id: string, accountId: string, type: "income" | "expense", amount: number, date: string, description: string) =>
    ({ id, accountId, type, amount, date, description });
  const rows = [
    m("o1", "nu", "expense", 980000, "2026-12-07", "Transferência enviada pelo Pix|Maria Souza Lima"),
    m("i1", "c6", "income", 980000, "2026-12-07", "MARIA SOUZA LIMA"),
    m("o2", "caixa", "expense", 520000, "2026-12-07", "PIX ENVIADO"),
    m("i2", "nu", "income", 520000, "2026-12-08", "Transferência Recebida|MARIA SOUZA LIMA"),
    // Valor redondo sem o nome da família: pode ser coincidência, fica como está.
    m("o3", "nu", "expense", 5000, "2026-12-09", "Pix enviado Padaria"),
    m("i3", "c6", "income", 5000, "2026-12-09", "Pix recebido João"),
    // Valor quebrado igual nos dois lados basta.
    m("o4", "mp", "expense", 429429, "2026-12-10", "Pix enviado"),
    m("i4", "nu", "income", 429429, "2026-12-10", "Transferência Recebida"),
    // Mesma conta, mesmo dia: movimentação interna.
    m("o5", "mp", "expense", 421220, "2026-12-10", "Dinheiro retirado"),
    m("i5", "mp", "income", 421220, "2026-12-10", "Dinheiro retirado Invest"),
    m("i6", "nu", "income", 1300000, "2026-12-11", "Transferência Recebida|EMPRESA LTDA"),
  ];
  const { between, internal } = pairOwnTransfers(rows, ["Maria Souza Lima"]);
  assert.deepEqual(between.map((b) => `${b.expenseId}>${b.incomeId}>${b.toAccountId}`).sort(), ["o1>i1>c6", "o2>i2>nu", "o4>i4>nu"]);
  assert.deepEqual(internal.sort(), ["i5", "o5"]);
});

test("parcelamento não é custo fixo", () => {
  assert.equal(looksLikeInstallment("YOUSE AUTO*8853-03/10 BRASILIA BRA"), true);
  assert.equal(looksLikeInstallment("EBN *PLAYSTATION CURITIBA BRA (4/4)"), true);
  assert.equal(looksLikeInstallment("All Drive 1/2"), true);
  assert.equal(looksLikeInstallment("APPLE.COM/BILL SAO PAULO BRA"), false);
  assert.equal(looksLikeInstallment("NETFLIX.COM SAO PAULO BRA"), false);
  assert.equal(looksLikeInstallment("Compra 12/03/2026"), false);
});

test("patrimônio líquido: o que se tem menos o que se deve", () => {
  const w = netWorth([
    { type: "checking", balance: 150000 },
    { type: "checking", balance: -20000 }, // cheque especial é dívida
    { type: "investment", balance: 1013486 },
    { type: "asset", balance: 50000000 },
    { type: "loan", balance: -41098366 },
    { type: "credit_card", balance: -926340 },
    { type: "credit_card", balance: 5000 }, // crédito a favor no cartão
  ]);
  assert.equal(w.cash, 155000);
  assert.equal(w.invested, 1013486);
  assert.equal(w.assets, 50000000);
  assert.equal(w.debts, 20000 + 41098366 + 926340);
  assert.equal(w.net, w.cash + w.invested + w.assets - w.debts);
  assert.equal(isCashType("savings"), true);
  assert.equal(isCashType("investment"), false);
});

test("aplicação e resgate de investimento pelo texto do extrato", () => {
  assert.equal(investmentMove("aplicacao rdb"), "apply");
  assert.equal(investmentMove("resgate rdb"), "redeem");
  assert.equal(investmentMove("transferencia recebida|resgate"), null);
  assert.equal(investmentMove("pix enviado aplicacoes ltda"), null);
});

const ptxPlan = (o: Partial<PlanTx>): PlanTx => ({
  id: Math.random().toString(36), accountId: "card", accountName: "Cartão", type: "expense", amount: 10000, date: "2026-12-05",
  description: "Loja", categoryId: null, fixed: false, recurrenceId: null, installmentNumber: null, installmentTotal: null, ...o,
});

test("planejamento: classificação e sobra do mês", () => {
  assert.deepEqual(parseInstallment(ptxPlan({ description: "ELETRICA ANDRA SAO PAULO BRA (2/6)" })), { n: 2, m: 6, base: "ELETRICA ANDRA SAO PAULO BRA" });
  assert.equal(parseInstallment(ptxPlan({ description: "APPLE.COM/BILL" })), null);
  assert.equal(classifyExpense(ptxPlan({ description: "YOUSE AUTO 03/10", fixed: true })), "fixed");
  assert.equal(classifyExpense(ptxPlan({ description: "Loja 3/10" })), "temporary");
  assert.equal(classifyExpense(ptxPlan({ recurrenceId: "r" })), "recurring");
  const [m] = monthlyBreakdown([
    ptxPlan({ type: "income", amount: 1000000 }),
    ptxPlan({ fixed: true, amount: 200000 }),
    ptxPlan({ description: "Loja 1/3", amount: 50000 }),
    ptxPlan({ amount: 250000 }),
    ptxPlan({ amount: 99999, date: "2026-11-30" }),
  ], ["2026-12"]);
  assert.deepEqual([m.income, m.fixed, m.temporary, m.variable, m.result], [1000000, 200000, 50000, 250000, 500000]);
  assert.equal(m.savingsRate, 0.5);
});

test("planejamento: parcelas que faltam e mês de liberação", () => {
  const rows = [
    ptxPlan({ description: "Geladeira (4/6)", amount: 30000, date: "2026-11-10" }),
    ptxPlan({ description: "Geladeira (5/6)", amount: 30000, date: "2026-12-10" }),
    ptxPlan({ description: "Curso 12/12", amount: 20000, date: "2026-12-03" }),
    ptxPlan({ description: "Antiga 2/9", amount: 5000, date: "2026-08-03" }), // sem parcela recente: ignora
    ptxPlan({ description: "Seguro 03/10", amount: 28628, date: "2026-12-03", fixed: true }), // custo fixo: fora
  ];
  const { plans, byMonth } = installmentPlans(rows, "2026-12");
  assert.deepEqual(plans.map((p) => `${p.description}|${p.remaining}|${p.lastMonth}|${p.freeFrom}`), ["Curso|0|2026-12|2027-01", "Geladeira|1|2027-01|2027-02"]);
  assert.deepEqual([...byMonth], [["2027-01", 30000]]);
});

test("planejamento: projeção usa contas fixas, parcelas e médias sem contar em dobro", () => {
  const rows: PlanTx[] = [];
  for (const month of ["2026-09", "2026-10", "2026-11"]) {
    rows.push(ptxPlan({ type: "income", accountId: "bank", amount: 500000, date: `${month}-15`, categoryId: "sal" })); // coberto pela conta fixa
    rows.push(ptxPlan({ type: "income", accountId: "bank", amount: 300000, date: `${month}-10` }));
    rows.push(ptxPlan({ amount: 120000, date: `${month}-08` }));
    rows.push(ptxPlan({ fixed: true, amount: 10000, date: `${month}-02` }));
    rows.push(ptxPlan({ accountId: "bank", amount: 130621, date: `${month}-15` })); // parcela do empréstimo já cadastrada
  }
  rows.push(ptxPlan({ description: "Geladeira (5/6)", amount: 30000, date: "2026-12-10" }));
  const recs: PlanRecurrence[] = [
    { type: "income", amount: 500000, frequency: "monthly", startDate: "2026-12-15", endDate: null, categoryId: "sal", accountId: "bank", description: "Salário" },
    { type: "expense", amount: 130621, frequency: "monthly", startDate: "2026-12-15", endDate: "2027-02-15", categoryId: "emp", accountId: "bank", description: "Empréstimo" },
  ];
  const p = project(rows, recs, "2026-12", 3);
  assert.deepEqual(p.assumptions, { otherIncome: 300000, fixedCosts: 10000, variable: 120000, baseMonths: ["2026-09", "2026-10", "2026-11"], skipped: [] });
  assert.deepEqual(p.months.map((m) => [m.month, m.income, m.fixed, m.installments, m.result]), [
    ["2027-01", 800000, 140621, 30000, 509379],
    ["2027-02", 800000, 140621, 0, 539379],
    ["2027-03", 800000, 10000, 0, 670000],
  ]);
  assert.equal(p.months[2].accumulated, 509379 + 539379 + 670000);
});

test("planejamento: centavos da primeira parcela não duplicam o parcelamento; mês atípico sai da média", async () => {
  const { installmentPlans, project } = await import("../src/lib/planning");
  const tx = (o: Partial<import("../src/lib/planning").PlanTx>) => ({
    id: Math.random().toString(), accountId: "c", accountName: "Cartão", type: "expense" as const, amount: 0, date: "2026-12-01",
    description: "", categoryId: null, fixed: false, recurrenceId: null, installmentNumber: null, installmentTotal: null, ...o,
  });
  const rows = [
    tx({ amount: 17793, date: "2026-11-05", description: "Eletrica 1/6" }),
    tx({ amount: 17790, date: "2026-12-05", description: "Eletrica 2/6" }),
    tx({ amount: 5000, date: "2026-12-06", description: "Loja 1/2" }),
    tx({ amount: 5000, date: "2026-12-06", description: "Loja 1/2" }),
  ];
  const { plans, byMonth } = installmentPlans(rows, "2026-12");
  assert.equal(plans.length, 3);
  assert.equal(plans.find((p) => p.description.startsWith("Eletrica"))!.remaining, 4);
  assert.equal(byMonth.get("2027-01"), 17790 + 10000);
  const inc = (m: string, amount: number) => tx({ type: "income", amount, date: `${m}-05`, description: "Receita" });
  const pr = project([inc("2026-07", 1000), inc("2026-08", 1100), inc("2026-09", 1000), inc("2026-10", 9000), inc("2026-11", 1200)], [], "2026-12");
  assert.deepEqual(pr.assumptions.baseMonths, ["2026-08", "2026-09", "2026-11"]);
  assert.deepEqual(pr.assumptions.skipped, ["2026-10"]);
  assert.equal(pr.assumptions.otherIncome, 1100);
  assert.equal(project([inc("2026-11", 900)], [], "2026-12").assumptions.otherIncome, 900);
});

// ---------- Roadmap: critérios de aceite ----------

test("parcelas: R$ 100,00 em 3 vezes soma exatamente R$ 100,00 (sobra de centavos na primeira)", async () => {
  const { splitInstallments } = await import("../src/lib/money");
  const parts = splitInstallments(10000, 3);
  assert.deepEqual(parts, [3334, 3333, 3333]);
  assert.equal(parts.reduce((s, v) => s + v, 0), 10000);
});

test("cartão: compra antes e no dia do fechamento caem em faturas diferentes", async () => {
  const { invoiceMonthFor } = await import("../src/lib/cards");
  assert.equal(invoiceMonthFor("2027-01-04", 5, 10), "2027-01");
  assert.equal(invoiceMonthFor("2027-01-05", 5, 10), "2027-02");
  // Vencimento em dia menor que o fechamento: vence no mês seguinte ao fechamento.
  assert.equal(invoiceMonthFor("2027-01-20", 25, 3), "2027-02");
});

test("recorrência: dia 31, fevereiro, ano bissexto, trimestral e semestral", async () => {
  const { occurrencesBetween } = await import("../src/lib/recurrence");
  assert.deepEqual(occurrencesBetween("2027-01-31", "monthly", null, "2027-04-30"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(occurrencesBetween("2028-01-31", "monthly", "2028-01-31", "2028-02-29"), ["2028-02-29"]);
  assert.deepEqual(occurrencesBetween("2027-01-15", "quarterly", null, "2027-12-31"), ["2027-01-15", "2027-04-15", "2027-07-15", "2027-10-15"]);
  assert.deepEqual(occurrencesBetween("2027-02-10", "semiannual", null, "2028-02-28"), ["2027-02-10", "2027-08-10", "2028-02-10"]);
  // Reexecutar a partir da última gerada não repete nada.
  assert.deepEqual(occurrencesBetween("2027-01-31", "monthly", "2027-04-30", "2027-04-30"), []);
});

test("saldo livre: cada compromisso entra uma vez e o déficit aparece", async () => {
  const { freeBalance } = await import("../src/lib/freeBalance");
  const f = freeBalance({
    today: "2027-01-10", cash: 500000, monthEnd: "2027-01-31", reserved: 50000,
    commitments: [
      { date: "2027-01-08", amount: 30000, label: "Luz (atrasada)", kind: "bill" },
      { date: "2027-01-12", amount: 120000, label: "Fatura Cartão", kind: "invoice" },
      { date: "2027-01-25", amount: 90000, label: "Aluguel", kind: "bill" },
    ],
    expectedIncome: [{ date: "2027-01-20", amount: 400000, label: "Salário" }],
  });
  assert.equal(f.until, "2027-01-19");
  assert.equal(f.dueTotal, 150000); // luz + fatura; o aluguel vence depois do salário
  assert.equal(f.overdue, 30000);
  assert.equal(f.free, 500000 - 150000 - 50000);
  assert.equal(f.days, 10);
  assert.equal(f.perDay, 30000);
  assert.equal(f.endOfMonth, 500000 + 400000 - 240000);
  const deficit = freeBalance({ today: "2027-01-10", cash: 10000, monthEnd: "2027-01-31", reserved: 0, expectedIncome: [], commitments: [{ date: "2027-01-15", amount: 25000, label: "Conta", kind: "bill" }] });
  assert.equal(deficit.free, -15000);
  assert.equal(deficit.perDay, 0);
  assert.equal(deficit.until, "2027-01-31");
});

test("cenários: Price, parcelas sem perder centavos e comparação que reproduz saldo inicial + entradas − saídas", async () => {
  const { pricePayment, financingCost, itemDeltas, compareScenario, hoursOfWork } = await import("../src/lib/scenarios");
  assert.equal(pricePayment(1000000, 0, 10), 100000);
  // R$ 10.000 a 2% ao mês em 12 vezes: parcela de R$ 945,60.
  assert.equal(pricePayment(1000000, 200, 12), 94560);
  assert.equal(financingCost(1000000, 200, 12).interest, 94560 * 12 - 1000000);
  const months = ["2027-01", "2027-02", "2027-03", "2027-04"];
  const inst = itemDeltas({ kind: "installments", label: "x", total: 10000, n: 3, start: "2027-02" }, months);
  assert.deepEqual([...inst.values()], [-3334, -3333, -3333]);
  assert.equal([...inst.values()].reduce((s, v) => s + v, 0), -10000);
  const monthly = itemDeltas({ kind: "monthly", label: "x", amount: -5000, start: "2027-02", months: 2 }, months);
  assert.deepEqual([...monthly.entries()], [["2027-02", -5000], ["2027-03", -5000]]);
  const base = months.map((month) => ({ month, result: 20000, income: 100000 }));
  const c = compareScenario(base, [
    { kind: "once", label: "viagem", amount: -70000, month: "2027-02" },
    { kind: "monthly", label: "aumento", amount: 10000, start: "2027-03", months: null },
  ], 30000);
  assert.deepEqual(c.months.map((m) => m.baseBalance), [50000, 70000, 90000, 110000]);
  assert.deepEqual(c.months.map((m) => m.simulatedBalance), [50000, 0, 30000, 60000]);
  assert.equal(c.totalImpact, -50000);
  assert.equal(c.months[3].simulatedBalance, 30000 + 4 * 20000 + c.totalImpact);
  assert.deepEqual(c.minSimulated, { month: "2027-02", balance: 0 });
  assert.equal(c.firstDeficit, null);
  assert.equal(c.months[1].commitment, 0.7);
  // O cenário não mexe na base.
  assert.deepEqual(base.map((b) => b.result), [20000, 20000, 20000, 20000]);
  assert.equal(compareScenario(base, [{ kind: "once", label: "x", amount: -60000, month: "2027-01" }], 30000).firstDeficit, "2027-01");
  assert.equal(hoursOfWork(50000, 800000, 160), 10);
  assert.equal(hoursOfWork(50000, 0, 160), null);
});

test("alertas: dobro só quando há lançamento digitado, assinatura candidata, parcela terminando e dispensa", async () => {
  const { buildInsights } = await import("../src/lib/insights");
  let n = 0;
  const tx = (o: Partial<import("../src/lib/insights").InsightTx>) => ({
    id: `t${++n}`, accountId: "a", type: "expense" as const, amount: 1000, date: "2026-12-05", description: "Loja", categoryId: null,
    categoryName: null, fixed: false, recurrenceId: null, installmentNumber: null, installmentTotal: null, imported: true, ...o,
  });
  const projection = { months: [], assumptions: { otherIncome: 0, fixedCosts: 0, variable: 0, baseMonths: [], skipped: [] } };
  const rows = [
    // Duas compras iguais vindas do banco: legítimas, sem alerta.
    tx({ description: "Padaria", amount: 1500 }), tx({ description: "Padaria", amount: 1500 }),
    // Uma digitada e uma importada iguais: alerta.
    tx({ description: "Farmácia", amount: 4200, imported: false }), tx({ description: "Farmácia", amount: 4200 }),
    // Cobrança mensal parecida em 3 dos últimos 4 meses, sem marca de custo fixo.
    tx({ description: "Academia X", amount: 9990, date: "2026-09-10" }), tx({ description: "Academia X", amount: 9990, date: "2026-10-10" }), tx({ description: "Academia X", amount: 10490, date: "2026-11-10" }),
    // Custo fixo que subiu.
    tx({ description: "Streaming", amount: 3990, fixed: true, date: "2026-10-03" }), tx({ description: "Streaming", amount: 3990, fixed: true, date: "2026-11-03" }), tx({ description: "Streaming", amount: 4490, fixed: true, date: "2026-12-03" }),
  ];
  const plans = [{ description: "Geladeira", accountName: "Cartão", amount: 30000, total: 10, remaining: 1, lastMonth: "2027-01", freeFrom: "2027-02" }];
  const input = { today: "2026-12-12", rows, bills: [], projection, plans };
  const all = buildInsights(input);
  const keys = all.map((i) => i.key.split(":")[0]).sort();
  assert.deepEqual(keys, ["dup", "end", "fix", "sub"]);
  assert.match(all.find((i) => i.key.startsWith("dup"))!.title, /Farmácia/);
  assert.match(all.find((i) => i.key.startsWith("fix"))!.title, /subiu R\$\s5,00/);
  const dismissed = new Set([all.find((i) => i.key.startsWith("sub"))!.key]);
  assert.equal(buildInsights(input, dismissed).some((i) => i.key.startsWith("sub")), false);
});

test("alertas: categoria acima da média exige três meses de base e contas juntas só alertam quando falta saldo", async () => {
  const { buildInsights } = await import("../src/lib/insights");
  let n = 0;
  const tx = (date: string, amount: number) => ({
    id: `c${++n}`, accountId: "a", type: "expense" as const, amount, date, description: `Compra ${n}`, categoryId: "lazer",
    categoryName: "Lazer", fixed: false, recurrenceId: null, installmentNumber: null, installmentTotal: null, imported: true,
  });
  const projection = { months: [], assumptions: { otherIncome: 0, fixedCosts: 0, variable: 0, baseMonths: [], skipped: [] } };
  const full = [tx("2026-08-10", 20000), tx("2026-09-10", 20000), tx("2026-10-10", 20000), tx("2026-11-10", 50000)];
  const hit = buildInsights({ today: "2026-12-12", rows: full, bills: [], projection, plans: [] });
  assert.equal(hit.length, 1);
  assert.match(hit[0].title, /Lazer: R\$\s500,00 em Nov\/26, 150% acima/);
  // Sem um dos três meses de base não há amostra suficiente.
  assert.equal(buildInsights({ today: "2026-12-12", rows: full.slice(1), bills: [], projection, plans: [] }).length, 0);
  // Contas juntas não são alerta por si só: só quando o saldo de hoje mais o que entra não cobre.
  const out = ["2026-12-20", "2026-12-20", "2026-12-21", "2027-01-05"].map((date) => ({ date, amount: 10000, description: "Conta" }));
  const flow = (cash: number, income: { date: string; amount: number }[] = []) =>
    buildInsights({ today: "2026-12-12", rows: [], bills: [], projection, plans: [], cashflow: { cash, income, out } });
  assert.equal(flow(40000).length, 0);
  assert.equal(flow(5000, [{ date: "2026-12-15", amount: 40000 }]).length, 0);
  // Entrada no mesmo dia do vencimento conta antes da saída.
  assert.equal(flow(0, [{ date: "2026-12-20", amount: 30000 }, { date: "2027-01-05", amount: 10000 }]).length, 0);
  const short = flow(15000, [{ date: "2027-01-02", amount: 50000 }]);
  assert.equal(short.length, 1);
  assert.match(short[0].title, /Pode faltar R\$\s150,00 em 21\/12\/2026/);
  assert.match(short[0].detail, /negativo a partir de 20\/12\/2026/);
});

test("indicadores: fórmulas, denominador zero e dados ausentes", async () => {
  const { indicators } = await import("../src/lib/indicators");
  const m = (month: string, income: number, fixed: number, temporary: number, variable: number) => ({ month, income, fixed, temporary, variable, result: income - fixed - temporary - variable, savingsRate: null });
  const base = [m("2026-10", 1000000, 300000, 100000, 400000), m("2026-11", 1000000, 300000, 100000, 400000)];
  const list = indicators({ base, oldest: m("2026-06", 900000, 250000, 0, 0), cash: 1000000, invested: 600000, assets: 5000000, debts: 3300000 });
  const get = (k: string) => list.find((i) => i.key === k)!.value;
  assert.equal(get("cost"), 800000);
  assert.equal(get("savings"), 0.2);
  assert.equal(get("commitment"), 0.4);
  assert.equal(get("installments"), 0.1);
  assert.equal(get("runway"), 2);
  assert.equal(get("debt"), 0.5);
  assert.equal(get("debtIncome"), 3.3);
  assert.equal(Math.round((get("fixedChange") as number) * 100), 20);
  const empty = indicators({ base: [], oldest: null, cash: 0, invested: 0, assets: 0, debts: 0 });
  assert.ok(empty.every((i) => i.value === null && i.missing));
});

import { buildMonthView, detectRecurring, signature, type MVInput, type MVTx } from "../src/lib/monthView";

const mv = (o: Partial<MVTx>): MVTx => ({
  id: Math.random().toString(36).slice(2), accountId: "chk", accountName: "Corrente", accountType: "checking", type: "expense",
  amount: 0, date: "2026-11-01", description: "", paid: true, fixed: false, recurrenceId: null, invoiceMonth: null,
  installmentNumber: null, installmentTotal: null, ...o,
});

test("signature ignora o meio de pagamento e os números", () => {
  assert.equal(signature("Transferência enviada pelo Pix|TELEFONICA BRASIL S.A."), signature("Transferência enviada|TELEFONICA BRASIL"));
  assert.equal(signature("Pagamento com QR Pix UNIFIQUE TELECOMUNI"), signature("Transferência enviada pelo Pix|UNIFIQUE TELECOMUNICACOES"));
  assert.equal(signature("DEBITO PRESTACAO HAB 0012"), "debito pr");
  assert.equal(signature("Transferência enviada pelo Pix|CELESC DI"), signature("Pagamento com Pix CELESC DISTRIBUICAO S.A."));
});

test("detectRecurring pega valor estável e ignora valor que varia", () => {
  const txs = [
    ...["2026-08-15", "2026-09-15", "2026-10-16", "2026-11-17"].map((date) => mv({ date, amount: 478300, description: "DEBITO PRESTACAO HAB" })),
    // Pix para a mesma pessoa todo mês, mas com valores muito diferentes: não é fixo.
    ...[["2026-09-03", 1500], ["2026-10-04", 35000], ["2026-11-05", 8000]].map(([date, amount]) => mv({ date: date as string, amount: amount as number, description: "Pix enviado Fulano" })),
    // Só dois meses: ainda não dá para dizer que é fixo.
    ...["2026-10-07", "2026-11-09"].map((date) => mv({ date, amount: 6800, description: "Pix|CELESC" })),
  ];
  const d = detectRecurring(txs, "2026-12");
  assert.deepEqual(d.map((x) => [x.label, x.amount, x.day]), [["DEBITO PRESTACAO HAB", 478300, 17]]);
});

test("buildMonthView: cartão entra pela fatura que vence no mês e fixos previstos entram no custo", () => {
  const card = { id: "card", name: "Cartão", dueDay: 10 };
  const input: MVInput = {
    today: "2026-12-12",
    cashAccounts: [{ id: "chk", name: "Corrente", balance: 1000000 }],
    invested: 500000,
    txs: [
      ...["2026-08-15", "2026-09-15", "2026-10-15", "2026-11-15"].map((date) => mv({ date, amount: 478300, description: "DEBITO PRESTACAO HAB" })),
      mv({ date: "2026-12-03", amount: 20000, description: "Mercado" }),
      mv({ date: "2026-12-20", amount: 50000, description: "Aluguel garagem", paid: false }),
      mv({ type: "income", date: "2026-12-05", amount: 900000, description: "Salário" }),
      mv({ type: "income", date: "2026-12-30", amount: 400000, description: "Salário", paid: false, recurrenceId: "r1" }),
      // Fatura que vence em dezembro (compras de novembro): 300 + assinatura 50 + parcela 2/3 de 100.
      mv({ accountId: "card", accountType: "credit_card", date: "2026-11-20", amount: 30000, description: "Loja", invoiceMonth: "2026-12" }),
      mv({ accountId: "card", accountType: "credit_card", date: "2026-11-21", amount: 5000, description: "Streaming", fixed: true, invoiceMonth: "2026-12" }),
      mv({ accountId: "card", accountType: "credit_card", date: "2026-11-22", amount: 10000, description: "TV 02/03", invoiceMonth: "2026-12" }),
      mv({ accountId: "card", accountType: "credit_card", date: "2026-12-22", amount: 10000, description: "TV 03/03", invoiceMonth: "2027-01" }),
      // Compra de dezembro no cartão: só pesa em janeiro.
      mv({ accountId: "card", accountType: "credit_card", date: "2026-12-08", amount: 99900, description: "Celular", invoiceMonth: "2027-01" }),
    ],
    cards: [card],
    invoices: [{ cardId: "card", month: "2026-12", total: 45000, paid: 0 }, { cardId: "card", month: "2027-01", total: 109900, paid: 0 }],
    recurrences: [{ type: "income", amount: 400000, frequency: "monthly", description: "Salário", accountId: "chk", accountType: "checking" }],
    loans: [{ name: "Financiamento", balance: -40000000, installmentsLeft: 300 }],
  };
  const v = buildMonthView(input);
  assert.equal(v.balance.cash, 1000000);
  // Custo do mês: fatura 450 + pago em conta 200 + a pagar 500 + financiamento previsto 4.783.
  assert.equal(v.cost.invTotal, 45000);
  assert.equal(v.cost.cashPaid, 20000);
  assert.equal(v.cost.cashPending, 50000);
  assert.deepEqual(v.cost.expected, [{ label: "DEBITO PRESTACAO HAB", amount: 478300, date: "2026-12-15" }]);
  assert.equal(v.cost.total, 45000 + 20000 + 50000 + 478300);
  assert.equal(v.cost.left, 45000 + 50000 + 478300);
  // Custo fixo: financiamento (histórico) + assinatura do cartão.
  assert.equal(v.fixed.total, 478300 + 5000);
  assert.equal(v.installments.loanTotal, 478300);
  assert.equal(v.installments.cardTotal, 10000);
  assert.equal(v.installments.cardAfter, 10000);
  assert.equal(v.installments.loanDebt, 40000000);
  assert.equal(v.income.fixedTotal, 400000);
  assert.equal(v.income.received, 900000);
  assert.equal(v.forecast, 1000000 + 400000 - v.cost.left);
});

test("buildMonthView: fixo já cadastrado como conta fixa não conta duas vezes", () => {
  const txs = ["2026-08-15", "2026-09-15", "2026-10-15", "2026-11-15"].map((date) => mv({ date, amount: 130500, description: "Parcela Paga | Dinheiro do negócio" }));
  const v = buildMonthView({
    today: "2026-12-12", cashAccounts: [], invested: 0, txs, cards: [], invoices: [], loans: [],
    recurrences: [{ type: "expense", amount: 130621, frequency: "monthly", description: "Empréstimo", accountId: "chk", accountType: "checking" }],
  });
  assert.equal(v.fixed.items.length, 1);
  assert.equal(v.fixed.items[0].source, "cadastrado");
  assert.equal(v.cost.expectedTotal, 0);
});

test("buildMonthView: parcelas futuras com descrição cortada e centavos diferentes são a mesma compra", () => {
  const c = (n: number, invoiceMonth: string, amount: number, description: string) =>
    mv({ accountId: "card", accountType: "credit_card", amount, invoiceMonth, date: `${invoiceMonth}-01`, description: `${description} ${n}/6` });
  const v = buildMonthView({
    today: "2026-12-12", cashAccounts: [], invested: 0, invoices: [], loans: [], recurrences: [],
    cards: [{ id: "card", name: "Cartão", dueDay: 10 }],
    txs: [
      c(1, "2026-12", 4602, "MERCADOLIVRE*MAGICTHEG"),
      ...[2, 3, 4, 5, 6].map((n) => c(n, `2027-0${n - 1}`, 4600, "MERCADOLIVRE*MAGI")),
      // Compra nova que só começa na fatura de janeiro: conta inteira.
      mv({ accountId: "card", accountType: "credit_card", amount: 10000, invoiceMonth: "2027-01", date: "2026-12-20", description: "Loja 1/3" }),
    ],
  });
  assert.equal(v.installments.cardTotal, 4602);
  assert.equal(v.installments.cardAfter, 5 * 4602 + 3 * 10000);
});

import { matchesPattern, remainingInParts } from "../src/lib/settleMatch";

test("matchesPattern acha o pagador sem ligar para acento, caixa e pontuação", () => {
  assert.ok(matchesPattern("Transferência Recebida|JR SISTEMAS SOLUCOES LTDA", "jr sistemas"));
  assert.ok(matchesPattern("PIX RECEBIDO JR-SISTEMAS", "JR SISTEMAS"));
  assert.ok(!matchesPattern("Transferência Recebida|Claudemir Avelino", "JR SISTEMAS"));
  assert.ok(!matchesPattern("qualquer coisa", "jr"));
  assert.ok(!matchesPattern("qualquer coisa", null));
  // A mesma loja escrita junta ou separada.
  assert.ok(matchesPattern("MP *AGROPETSHOPVI OSASCO BRA", "AGRO PET SHOP"));
  assert.ok(matchesPattern("AGRO PET SHOP VILA NOV JOINVILLE BRA", "agropetshop"));
});

test("remainingInParts: abate o recebido e encerra com diferença de arredondamento", () => {
  assert.equal(remainingInParts(2350000, 1050000), 1300000);
  assert.equal(remainingInParts(2350000, 2350000), 0);
  assert.equal(remainingInParts(2350000, 2340000), 0); // faltam R$ 100: menos de 1%
  assert.equal(remainingInParts(2350000, 2600000), 0);
});

test("projeto em sociedade: custo total, parte de cada um e acerto", async () => {
  const { partnership } = await import("../src/lib/partnership");
  // Saiu das minhas contas 22.896,64; o sócio mandou 10.000 e pagou 270 direto.
  const p = partnership({ paid: 2289664, income: 0, back: 1000000, partnerPaid: 27000, shareBps: 5000 });
  assert.deepEqual(p, { total: 2316664, theirs: 1158332, mine: 1158332, theirPaid: 1027000, owed: 131332 });
  // Sócio que pagou além da parte dele fica com crédito; estorno reduz o custo total.
  assert.equal(partnership({ paid: 100000, income: 20000, back: 70000, partnerPaid: 0, shareBps: 5000 }).owed, -30000);
  assert.equal(partnership({ paid: 100000, income: 0, back: 0, partnerPaid: 0, shareBps: 2500 }).mine, 75000);
});

test("lucro da revenda: divisão, acerto com o sócio e prejuízo", async () => {
  const { saleResult } = await import("../src/lib/partnership");
  const r = saleResult({ sale: 3182000, total: 2440664, shareBps: 5000, theirPaid: 1151000 });
  assert.deepEqual(r, { profit: 741336, theirs: 370668, mine: 370668, toPartner: 1521668 });
  // O que sobra para mim cobre o que coloquei mais a minha parte do lucro.
  assert.equal(3182000 - r.toPartner, 1289664 + r.mine);
  assert.equal(saleResult({ sale: 2000000, total: 2440664, shareBps: 5000, theirPaid: 1151000 }).mine, -220332);
  assert.equal(saleResult({ sale: 100, total: 40, shareBps: 0, theirPaid: 0 }).mine, 60);
});
