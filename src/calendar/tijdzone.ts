/**
 * Tijden in agendabestanden. De naam van een tijdzone is genoeg: we kennen de regels zelf. Veel programma's sturen die regels niet mee, en
 * dan schoof een afspraak op met de klok van de server. Zelfde regels op de telefoon: agenda/Ics.java.
 */
import ICAL from "ical.js";
import { utcToWall, wallToUtc } from "./recurrence.js";

type Tijd = InstanceType<typeof ICAL.Time>;
type Veld = InstanceType<typeof ICAL.Property>;
/** Voor een tijd zonder tijdzone: "negen uur" is dan gewoon negen uur hier. */
export const STANDAARD = "Europe/Amsterdam";

/** Outlook en Exchange gebruiken de namen van Windows. */
const WINDOWS_ZONES: Record<string, string> = {
  "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
  "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev", "GTB Standard Time": "Europe/Bucharest",
  "Turkey Standard Time": "Europe/Istanbul", "Russian Standard Time": "Europe/Moscow", "Israel Standard Time": "Asia/Jerusalem",
  "South Africa Standard Time": "Africa/Johannesburg", "Morocco Standard Time": "Africa/Casablanca", "Arabian Standard Time": "Asia/Dubai",
  "India Standard Time": "Asia/Kolkata", "SE Asia Standard Time": "Asia/Bangkok", "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai", "Tokyo Standard Time": "Asia/Tokyo", "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland", "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver", "Pacific Standard Time": "America/Los_Angeles", "Atlantic Standard Time": "America/Halifax",
  "E. South America Standard Time": "America/Sao_Paulo", "SA Western Standard Time": "America/La_Paz",
};
/** Een tijdzone die we kennen, of null. Ook "/mozilla.org/20070129_1/Europe/Amsterdam". */
export function bekendeZone(tzid: unknown): string | null {
  if (typeof tzid !== "string" || !tzid || tzid === "floating") return null;
  for (const naam of [WINDOWS_ZONES[tzid] ?? tzid, tzid.split("/").slice(-2).join("/")])
    try { new Intl.DateTimeFormat("en-US", { timeZone: naam }); return naam; } catch { /* volgende */ }
  return null;
}
/** De tijdzone die voor dit veld geldt. null: alleen het tijdstip telt (een zone die alleen dit bestand kent). */
export function zoneVan(veld: Veld | null, t: Tijd, zwevend = STANDAARD): string | null {
  if (t.isDate) return null;
  if (t.zone === ICAL.Timezone.utcTimezone) return "UTC";
  const tzid = veld?.getParameter("tzid"), zone = bekendeZone(tzid);
  if (zone) return zone;
  return tzid && t.zone && t.zone !== ICAL.Timezone.localTimezone ? null : zwevend;
}
export function tijdstip(veld: Veld | null, t: Tijd, zwevend = STANDAARD): number {
  const klok = Date.UTC(t.year, t.month - 1, t.day, ...(t.isDate ? [] : [t.hour, t.minute, t.second]) as []);
  if (t.isDate) return klok;
  const zone = zoneVan(veld, t, zwevend);
  return zone ? wallToUtc(klok, zone) : t.toJSDate().getTime();
}

const klok = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "").replace("Z", ""), UUR = 36e5;
const verschil = (min: number) => `${min < 0 ? "-" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}${String(Math.abs(min) % 60).padStart(2, "0")}`;
const gemaakt = new Map<string, string[]>();
/** De regels van een tijdzone (VTIMEZONE), zoals ze nu gelden. Een agendabestand hoort ze mee te sturen; Outlook leest de tijden anders verkeerd. */
export function vtimezone(tz: string): string[] {
  const nu = new Date().getUTCFullYear(), sleutel = `${tz} ${nu}`, al = gemaakt.get(sleutel); if (al) return al;
  const min = (t: number) => Math.round((utcToWall(t, tz) - t) / 60_000);
  const wissels = (jaar: number) => {
    const w: { klok: number; van: number; naar: number }[] = [];
    for (let t = Date.UTC(jaar, 0, 1); t < Date.UTC(jaar + 1, 0, 1); t += 24 * UUR) {
      let a = t, b = t + 24 * UUR; const van = min(a), naar = min(b); if (van === naar) continue;
      while (b - a > 60_000) { const m = a + Math.floor((b - a) / 120_000) * 60_000; if (min(m) === van) a = m; else b = m; }
      w.push({ klok: b + van * 60_000, van, naar });
    }
    return w;
  };
  // Welke zondag van de maand het is, volgt uit een paar jaar naast elkaar: altijd de laatste, of altijd de zoveelste.
  const jaren = [nu, nu + 1, nu + 2, nu + 3, nu + 4, nu + 5].map(wissels), eerste = jaren[0], uit = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  const zomer = Math.max(...eerste.flatMap((w) => [w.van, w.naar]));
  if (!eerste.length) uit.push("BEGIN:STANDARD", "DTSTART:19700101T000000", `TZOFFSETFROM:${verschil(min(Date.now()))}`, `TZOFFSETTO:${verschil(min(Date.now()))}`, "END:STANDARD");
  eerste.forEach((w, i) => {
    const zelfde = jaren.map((j) => j[i]).filter(Boolean).map((x) => new Date(x.klok)), soort = w.naar === zomer ? "DAYLIGHT" : "STANDARD";
    const laatste = (d: Date) => new Date(+d + 7 * 24 * UUR).getUTCMonth() !== d.getUTCMonth(), maand = zelfde[0].getUTCMonth(), dag = zelfde[0].getUTCDay();
    const vast = zelfde.length === jaren.length && zelfde.every((d) => d.getUTCMonth() === maand && d.getUTCDay() === dag);
    const nr = vast && zelfde.every(laatste) ? -1 : vast && new Set(zelfde.map((d) => Math.ceil(d.getUTCDate() / 7))).size === 1 ? Math.ceil(zelfde[0].getUTCDate() / 7) : 0;
    uit.push(`BEGIN:${soort}`);
    if (nr) {
      const d = new Date(Date.UTC(1970, nr < 0 ? maand + 1 : maand, nr < 0 ? 0 : 1)); // de laatste of eerste dag van die maand in 1970
      d.setUTCDate(d.getUTCDate() + (nr < 0 ? -((d.getUTCDay() - dag + 7) % 7) : ((dag - d.getUTCDay() + 7) % 7) + (nr - 1) * 7));
      uit.push(`DTSTART:${klok(+d + (w.klok % (24 * UUR)))}`, `RRULE:FREQ=YEARLY;BYMONTH=${maand + 1};BYDAY=${nr}${["SU", "MO", "TU", "WE", "TH", "FR", "SA"][dag]}`);
    } else uit.push(`DTSTART:${klok(w.klok)}`, ...jaren.slice(1).map((j) => j[i]).filter(Boolean).map((x) => `RDATE:${klok(x.klok)}`)); // geen vaste regel: de komende jaren los
    uit.push(`TZOFFSETFROM:${verschil(w.van)}`, `TZOFFSETTO:${verschil(w.naar)}`, `END:${soort}`);
  });
  uit.push("END:VTIMEZONE"); gemaakt.set(sleutel, uit);
  return uit;
}
