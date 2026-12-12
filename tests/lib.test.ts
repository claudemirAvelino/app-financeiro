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
