import { addDays, addMonths } from "./dates";
import type { Frequency } from "@/db/schema";

/** k-ésima ocorrência (k = 0 é a própria data inicial). */
export function occurrence(start: string, frequency: Frequency, k: number): string {
  if (frequency === "weekly") return addDays(start, 7 * k);
  if (frequency === "yearly") return addMonths(start, 12 * k);
  if (frequency === "quarterly") return addMonths(start, 3 * k);
  if (frequency === "semiannual") return addMonths(start, 6 * k);
  return addMonths(start, k);
}

/** Ocorrências depois de `after` (exclusivo; null = desde o início) até `until` (inclusivo). */
export function occurrencesBetween(
  start: string,
  frequency: Frequency,
  after: string | null,
  until: string,
): string[] {
  const out: string[] = [];
  for (let k = 0; k < 1000; k++) {
    const d = occurrence(start, frequency, k);
    if (d > until) break;
    if (after === null || d > after) out.push(d);
  }
  return out;
}
