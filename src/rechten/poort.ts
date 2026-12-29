/**
 * Bewaakt op één plek of iemand een app mag gebruiken die elke cloud heeft (Mail, Agenda, Foto's …): elk verzoek komt langs requireAuth, en die
 * vraagt het hier. Een app uit src/gebruik bewaakt zichzelf met requireOnderdeel. Ook programma's met een app-wachtwoord (mail, agenda, bestanden)
 * en zoeken, meldingen en de wegwijzer kijken hiernaar. Wat iemand bewaarde blijft staan, en mail blijft binnenkomen.
 */
import { geldt } from "../beleid/index.js";
import { regels } from "../inlogregels.js";
import { inEenKeer } from "../momentopname.js";
import { magApp } from "./stand.js";

/** Het eerste stuk van het adres, en bij welke app dat hoort. Een nieuwe groep adressen voor zo'n app: hier een woord erbij. */
const VAN: Record<string, readonly string[]> = {
  mail: ["mail", "mail-kopie", "mail-start", "mailprogramma", "gmail"],
  agenda: ["agenda", "agenda-volgen", "boeken", "calendar", "calendars", "events", "ruimtes"],
  contacten: ["adresboeken", "contact-dubbel", "contacts"],
  fotos: ["albums", "faces", "fotozoeken", "kaart", "photos"],
  bestanden: ["bestanden", "elders", "gdrive"],
  taken: ["taken"], notities: ["notities"], kluis: ["kluis"], assistent: ["assistent"],
};
const APP = new Map(Object.entries(VAN).flatMap(([app, woorden]) => woorden.map((w) => [w, app] as const)));
export const KERNAPPS = Object.keys(VAN);
/** Eén bestand bekijken of in een map zetten hoort ook bij andere apps: een bon bij Onkosten, een bijlage in Chat, een stuk om te ondertekenen. */
const OPEN: Record<string, readonly string[]> = { POST: ["upload", "scan"], GET: ["", "/inhoud/*", "/beeld", "/mini", "/zip"].map((r) => `:id${r}`) };

/** De app waar dit adres bij hoort en die deze persoon niet mag gebruiken. */
function dicht(id: number, method: string, route: string): string | null {
  const app = APP.get(/^\/api\/([a-z-]+)/.exec(route)?.[1] ?? "");
  const open = app === "bestanden" && OPEN[method === "HEAD" ? "GET" : method]?.includes(route.replace("/api/bestanden/", ""));
  return app && !open && !inEenKeer(() => magApp(id, app)) ? app : null;
}
/** Welke app er bij een recht van een app-wachtwoord hoort. De kopie thuis is van de eigenaar. */
const PROGRAMMA: Record<string, string> = { mail: "mail", caldav: "agenda", carddav: "contacten", bestanden: "bestanden" };
function programma(id: number, scopes: string[], eigen = true): string[] {
  return inEenKeer(() => {
    const mag = !eigen || geldt("eigen-programmas", id).waarde === true;
    return scopes.filter((s) => !PROGRAMMA[s] || (mag && magApp(id, PROGRAMMA[s])));
  });
}
regels.rechten = { dicht, programma };
