import { parseMoney } from "../money";
import { isISODate } from "../dates";
import type { ParseResult, ParsedRow } from "./types";

export function splitCSV(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") {
      quoted = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join("\n");
  const counts = [";", "\t", ","].map((d) => [d, sample.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

const DATE_HEADERS = ["data", "date", "data lancamento", "data do lancamento", "data da compra", "data movimento", "dt"];
const DESC_HEADERS = ["descricao", "description", "title", "titulo", "historico", "lancamento", "estabelecimento", "memo", "detalhes", "nome"];
const AMOUNT_HEADERS = ["valor", "amount", "quantia", "valor (r$)", "valor r$", "montante"];
const CREDIT_HEADERS = ["credito", "entrada", "entradas", "credit", "valor credito"];
const DEBIT_HEADERS = ["debito", "saida", "saidas", "debit", "valor debito"];

function findCol(header: string[], names: string[]): number {
  for (const n of names) {
    const i = header.indexOf(n);
    if (i >= 0) return i;
  }
  for (const n of names) {
    const i = header.findIndex((h) => h.startsWith(n));
    if (i >= 0) return i;
  }
  return -1;
}

export function parseDate(s: string): string | null {
  const v = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    return isISODate(iso) ? iso : null;
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})/.exec(v);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    const iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isISODate(iso) ? iso : null;
  }
  return null;
}

/**
 * Lê CSVs de extrato/fatura. Detecta delimitador e colunas pelo cabeçalho
 * (data, descrição, valor — ou colunas separadas de crédito e débito).
 */
export function parseCSV(text: string): ParseResult {
  const table = splitCSV(text.replace(/^﻿/, ""), detectDelimiter(text));
  // Alguns bancos colocam linhas de título antes do cabeçalho real.
  const headerIdx = table.findIndex((r) => {
    const h = r.map(norm);
    return findCol(h, DATE_HEADERS) >= 0 && (findCol(h, AMOUNT_HEADERS) >= 0 || findCol(h, DEBIT_HEADERS) >= 0);
  });
  if (headerIdx < 0) {
    throw new Error(
      "Não encontrei as colunas do arquivo. O CSV precisa ter um cabeçalho com data, descrição e valor.",
    );
  }
  const header = table[headerIdx].map(norm);
  const iDate = findCol(header, DATE_HEADERS);
  const iDesc = findCol(header, DESC_HEADERS);
  const iAmount = findCol(header, AMOUNT_HEADERS);
  const iCredit = findCol(header, CREDIT_HEADERS);
  const iDebit = findCol(header, DEBIT_HEADERS);

  const rows: ParsedRow[] = [];
  let skipped = 0;
  for (const r of table.slice(headerIdx + 1)) {
    const date = parseDate(r[iDate] ?? "");
    let amount: number | null = null;
    if (iAmount >= 0) amount = parseMoney(r[iAmount] ?? "");
    else {
      const credit = iCredit >= 0 ? parseMoney(r[iCredit] ?? "") : null;
      const debit = parseMoney(r[iDebit] ?? "");
      if (credit) amount = Math.abs(credit);
      else if (debit) amount = -Math.abs(debit);
    }
    if (!date || amount === null || amount === 0) {
      skipped++;
      continue;
    }
    const description = (iDesc >= 0 ? r[iDesc] ?? "" : "").trim().replace(/\s+/g, " ") || "Sem descrição";
    rows.push({ date, description, amount });
  }
  return { rows, skipped };
}
