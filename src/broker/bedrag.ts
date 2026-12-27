/** Rekenen met bedragen in centen, en hoe bedragen en dagen eruitzien. */

export const toCents = (v: string | number) => Math.round(Number(v) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
/** Bedrag inclusief btw → exclusief + btw (afgerond op centen; samen altijd precies het bedrag inclusief). */
export function vatSplit(inclCents: number, percent: number) {
  const excl = Math.round((inclCents * 100) / (100 + percent));
  return { excl, vat: inclCents - excl };
}
/** 2495 of "24.95" → "€ 24,95"; 123456 → "€ 1.234,56". */
export function euro(v: number | string) {
  const cents = typeof v === "number" ? v : toCents(v);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}€ ${whole},${String(abs % 100).padStart(2, "0")}`;
}
/** "2026-10-10" → "10 oktober 2026". */
export function dateNl(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${MONTHS[m - 1]} ${y}`;
}

export const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
