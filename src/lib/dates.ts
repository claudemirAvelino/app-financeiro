// Datas são strings "AAAA-MM-DD" e meses "AAAA-MM", sem fuso, para evitar
// deslocamentos de dia. "Hoje" é calculado no horário de Brasília.

export const TIMEZONE = "America/Sao_Paulo";

export function todayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(now);
}

export function isISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isMonth(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthOf(dateISO: string): string {
  return dateISO.slice(0, 7);
}

export function addMonthsToMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

/** Soma meses mantendo o dia, limitado ao último dia do mês de destino. */
export function addMonths(dateISO: string, n: number): string {
  const day = Number(dateISO.slice(8, 10));
  const month = addMonthsToMonth(monthOf(dateISO), n);
  const [y, m] = month.split("-").map(Number);
  const d = Math.min(day, daysInMonth(y, m));
  return `${month}-${String(d).padStart(2, "0")}`;
}

export function addDays(dateISO: string, n: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function monthStart(month: string): string {
  return `${month}-01`;
}

export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
}

export function formatDate(dateISO: string): string {
  const [y, m, d] = dateISO.split("-");
  return `${d}/${m}/${y}`;
}

const MONTHS = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

export function formatMonth(month: string, short = false): string {
  const [y, m] = month.split("-").map(Number);
  const name = MONTHS[m - 1];
  return short ? `${name.slice(0, 3)}/${String(y).slice(2)}` : `${name} de ${y}`;
}

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function formatDayLabel(dateISO: string): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")} · ${WEEKDAYS[wd]}`;
}

/** Lê ?m=AAAA-MM; se ausente ou inválido, usa o mês atual. */
export function resolveMonth(param: string | string[] | undefined): string {
  const v = Array.isArray(param) ? param[0] : param;
  return v && isMonth(v) ? v : monthOf(todayISO());
}
