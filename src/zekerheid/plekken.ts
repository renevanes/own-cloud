/**
 * Waar de gegevens staan en wat er gebeurt als er iets wegvalt. Zuivere functies: de stand van de cloud gaat erin, een antwoord
 * komt eruit. Het scherm (web/features/zekerheid.js) maakt er gewone woorden van.
 *
 * De regel is met opzet streng. Doorwerken kan alleen als er een server met alle gegevens overblijft én meer dan de helft van de
 * servers die meebeslissen elkaar nog bereikt (raft.ts); anders zou een afgesneden server op eigen houtje verder kunnen gaan. Twee
 * servers in hetzelfde land lijken dus veilig, maar als dat land wegvalt staat de cloud stil. Zijn er te weinig servers om het over te
 * nemen, dan beslist alleen de hoofdserver (stemmers.ts): valt een ander weg, dan werkt hij gewoon door.
 */
import { neemtOver } from "../cluster/stemmers.js";

export type Soort = "hoofd" | "reserve" | "getuige" | "kopie" | "thuis";
export interface Plek {
  soort: Soort;
  stad: string | null;
  land: string | null;
  /** Id en naam van de aanbieder; null bij een eigen server of als we hem niet herkennen. */
  cloud: string | null;
  naam: string;
  /** "aanbieder/regio", voor de kaart. */
  kaart?: string;
  /** Doet deze plek het nu? */
  werkt: boolean;
  /** Een scheidsrechter die een telefoon is (cluster/telefoon). */
  telefoon?: boolean;
  /** Een scheidsrechter die je eigen opslag is (cluster/opslagstem). De back-up die daar ook staat, is een aparte plek in de lijst. */
  opslag?: boolean;
}
/** door = werkt verder; stil = alles staat er nog, maar de cloud wacht; terug = opnieuw opbouwen uit een back-up; thuis = alleen de kopie thuis is over. */
export type Uitslag = "door" | "stil" | "terug" | "thuis" | "weg";
export const ERNST: Uitslag[] = ["door", "stil", "terug", "thuis", "weg"];

/** De telefoon van de eigenaar, als die meebeslist. Waar hij is weten we niet, en hoeft ook niet: hij reist met iemand mee. */
export const telefoonPlek = (werkt: boolean): Plek => ({ soort: "getuige", telefoon: true, stad: null, land: null, cloud: null, naam: "je telefoon", werkt });
/** Je eigen opslag die meebeslist: op dezelfde plek als waar je back-up staat. */
export const opslagGetuige = (p: Plek, werkt: boolean): Plek => ({ ...p, soort: "getuige", opslag: true, werkt });
const STEMT = new Set<Soort>(["hoofd", "reserve", "getuige"]);
/** Plekken met een volledige kopie. De derde server beslist alleen mee en heeft geen gegevens. */
export const metGegevens = (p: Plek[]) => p.filter((x) => x.soort !== "getuige");

/** Wat er over is als alles waarvoor `weg` geldt tegelijk wegvalt. Wat het nu al niet doet, telt nergens mee. */
export function uitval(plekken: Plek[], weg: (p: Plek) => boolean): Uitslag {
  // Een telefoon of opslag die er niet is, stemt ook niet mee: dan beslist de hoofdserver alleen.
  const alle = plekken.filter((p) => STEMT.has(p.soort) && !((p.telefoon || p.opslag) && !p.werkt)), over = plekken.filter((p) => p.werkt && !weg(p));
  const servers = over.filter((p) => STEMT.has(p.soort)), data = servers.some((p) => p.soort !== "getuige");
  if (data && !neemtOver(alle.map((p) => ({ kind: p.soort === "getuige" ? "witness" : "data" })))) return servers.some((p) => p.soort === "hoofd") ? "door" : "stil";
  if (data) return servers.length > alle.length / 2 ? "door" : "stil";
  if (over.some((p) => p.soort === "kopie")) return "terug";
  return over.some((p) => p.soort === "thuis") ? "thuis" : "weg";
}

export interface Gevolg { waar: string; uitslag: Uitslag }
type Soortverlies = "stad" | "land" | "cloud";
/** Voor elke stad, elk land en elke cloud apart: wat gebeurt er als juist die wegvalt? Het ergste staat vooraan. */
export function gevolgenVan(plekken: Plek[]): Record<Soortverlies, Gevolg[]> {
  const per = (veld: Soortverlies) => [...new Set(plekken.filter((p) => p.soort !== "thuis").map((p) => p[veld]).filter((x): x is string => !!x))]
    .map((waar) => ({ waar, uitslag: uitval(plekken, (p) => p.soort !== "thuis" && p[veld] === waar) }))
    .sort((a, b) => ERNST.indexOf(b.uitslag) - ERNST.indexOf(a.uitslag) || a.waar.localeCompare(b.waar));
  return { stad: per("stad"), land: per("land"), cloud: per("cloud") };
}

export type Oordeel = "sterk" | "kan" | "zwak";
/** Blijft je cloud werken? Sterk: welke stad, welk land of welke cloud er ook wegvalt. */
export function blijftWerken(g: Record<Soortverlies, Gevolg[]>): Oordeel {
  const door = (l: Gevolg[]) => l.length > 0 && l.every((x) => x.uitslag === "door");
  return door(g.stad) && door(g.land) && door(g.cloud) ? "sterk" : door(g.stad) || door(g.cloud) ? "kan" : "zwak";
}
/** Raak je niets kwijt? Sterk: drie volledige kopieën, bij meer dan één cloud, en het terughalen is pas nog gelukt. */
export function nietsKwijt(plekken: Plek[], getest: boolean): Oordeel {
  const p = metGegevens(plekken).filter((x) => x.werkt), clouds = new Set(p.map((x) => (x.soort === "thuis" ? "thuis" : x.cloud ?? x.naam))).size;
  if (p.length < 2) return "zwak";
  return p.length >= 3 && clouds >= 2 && getest ? "sterk" : "kan";
}
