import { parseMoney } from "../money";
import { isISODate } from "../dates";
import type { ParseResult, ParsedRow } from "./types";

function tag(block: string, name: string): string | undefined {
  // OFX 1.x (SGML) não fecha as tags; OFX 2.x (XML) fecha. O valor vai até "<" ou fim de linha.
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block);
  const v = m?.[1].trim();
  return v || undefined;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function parseOFX(text: string): ParseResult {
  const rows: ParsedRow[] = [];
  let skipped = 0;
  const blocks = text.match(/<STMTTRN>[\s\S]*?(?=<STMTTRN>|<\/BANKTRANLIST>|<\/STMTTRN>|$)/gi) ?? [];
  for (const block of blocks) {
    const dt = tag(block, "DTPOSTED");
    const amt = tag(block, "TRNAMT");
    const date = dt ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` : "";
    const amount = amt ? parseMoney(amt) : null;
    if (!isISODate(date) || amount === null || amount === 0) {
      skipped++;
      continue;
    }
    const memo = tag(block, "MEMO");
    const name = tag(block, "NAME");
    const description = decodeEntities(
      [name, memo].filter((v, i, a) => v && a.indexOf(v) === i).join(" - ") || "Sem descrição",
    ).replace(/\s+/g, " ");
    rows.push({ date, description, amount, externalId: tag(block, "FITID") });
  }
  return { rows, skipped };
}
