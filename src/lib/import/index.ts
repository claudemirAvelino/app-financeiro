import { parseCSV } from "./csv";
import { parseOFX } from "./ofx";
import type { ParseResult } from "./types";

export type { ParsedRow, ParseResult } from "./types";

/** Extratos brasileiros costumam vir em Windows-1252; tenta UTF-8 primeiro. */
export function decodeBankFile(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function parseBankFile(fileName: string, bytes: Uint8Array): ParseResult {
  const text = decodeBankFile(bytes);
  const isOFX = /\.(ofx|qfx)$/i.test(fileName) || /<OFX>/i.test(text);
  return isOFX ? parseOFX(text) : parseCSV(text);
}

export function normalizeDescription(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** A descrição indica parcela ("3/10", "(4/4)")? Parcelamento é custo temporário, não custo fixo. */
export function looksLikeInstallment(description: string): boolean {
  return /(^|[^\d/])\d{1,2}\/\d{1,2}(?![\d/])/.test(description);
}
