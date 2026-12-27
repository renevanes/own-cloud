/** Welke dag het is in Nederland. */

/** Datum (JJJJ-MM-DD) in Nederlandse tijd. */
export function todayNl(at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
