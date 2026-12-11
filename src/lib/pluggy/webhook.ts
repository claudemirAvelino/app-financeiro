import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Confere o cabeçalho `X-Pluggy-Signature` (`t=<segundos>,v1=<HMAC-SHA256 em hex de "t.corpo">`),
 * no mesmo formato validado pelo SDK oficial do Pluggy.
 */
export function validPluggySignature(body: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header || !secret) return false;
  const parts = new Map(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !/^[1-9][0-9]{0,11}$/.test(t) || !v1 || !/^[0-9a-fA-F]{64}$/.test(v1)) return false;
  if (Math.abs(Math.floor(now / 1000) - Number(t)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(v1, "hex"));
}
