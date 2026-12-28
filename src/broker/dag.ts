/** Welke dag het is in Nederland. */

/** Eén keer maken: een nieuwe voor elke regel van een lange lijst is merkbaar traag. */
const dag = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });
/** Datum (JJJJ-MM-DD) in Nederlandse tijd. */
export const todayNl = (at = new Date()): string => dag.format(at);
