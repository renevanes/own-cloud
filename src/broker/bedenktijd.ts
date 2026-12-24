/** De bedenktijd van een consument: 14 dagen, en langer als de laatste dag in een weekend of op een feestdag valt. */
import type { OrderRow } from "./db.js";
import { todayNl } from "./context.js";

const plusDagen = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** Eerste paasdag (JJJJ-MM-DD), met de rekenregel van Meeus/Butcher. */
export function pasen(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, "0")}-${String((n % 31) + 1).padStart(2, "0")}`;
}

/** Zaterdag, zondag of een algemeen erkende feestdag (Algemene termijnenwet): dan loopt een termijn door. */
export function vrijeDag(date: string): boolean {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (wd === 0 || wd === 6) return true;
  const y = Number(date.slice(0, 4)), md = date.slice(5), p = pasen(y);
  const koningsdag = new Date(`${y}-04-27T00:00:00Z`).getUTCDay() === 0 ? "04-26" : "04-27";
  return ["01-01", "05-05", "12-25", "12-26", koningsdag].includes(md) || [-2, 1, 39, 50].some((n) => plusDagen(p, n) === date);
}

/** De laatste dag van de bedenktijd: 14 dagen na de dag van bestellen (of betalen, als dat later was). */
export function bedenktijdTot(o: Pick<OrderRow, "created_at" | "paid_at">): string {
  let d = plusDagen(todayNl(new Date(o.paid_at ?? o.created_at)), 14);
  while (vrijeDag(d)) d = plusDagen(d, 1);
  return d;
}
