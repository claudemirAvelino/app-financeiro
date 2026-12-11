export type ParsedRow = {
  date: string; // AAAA-MM-DD
  description: string;
  /** Centavos com sinal: negativo = saída, positivo = entrada. */
  amount: number;
  /** Identificador único do banco, quando o arquivo traz (FITID do OFX). */
  externalId?: string;
};

export type ParseResult = { rows: ParsedRow[]; skipped: number };
