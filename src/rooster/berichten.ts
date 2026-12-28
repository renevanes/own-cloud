/** Wat er over het rooster in je meldingen komt. Eén bericht per keer dat er gedeeld wordt, niet per dienst. */
import { dagHier } from "../dag.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { naam } from "../team/mensen.js";
import { DEEL, dienstenVan, leden, planners, plus, raakt, type Dienst } from "./basis.js";
import { kanNiet, wegTussen } from "./letop.js";

registreerSoort({ id: "team.rooster", onderdeel: "team", deel: DEEL, naam: "Je rooster is klaar of gewijzigd", uitleg: "Eén bericht per keer dat er iets voor jou verandert.", direct: true });
registreerSoort({ id: "team.dienstvrij", onderdeel: "team", deel: DEEL, naam: "Er is een dienst vrij", uitleg: "Of een collega zoekt iemand die een dienst overneemt.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "team.dienstvraag", onderdeel: "team", deel: DEEL, naam: "Iemand wil een dienst overnemen", uitleg: "Als jij het rooster maakt.", direct: true });

const klok = (m: number) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, "0")}`;
/** "ma 11 jan, 9:00 tot 17:00", in de taal van wie het leest. */
export function wanneer(d: Pick<Dienst, "dag" | "begin" | "eind">, wie: number) {
  const taal = taalVoor(wie), dag = new Date(parseDay(d.dag)).toLocaleDateString(taal === "en" ? "en-GB" : "nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return vertaalBericht(taal, `${dag}, ${klok(d.begin)} tot ${klok(d.eind)}`, { los: true });
}
const stuur = (wie: number, soort: string, titel: string, tekst: string, link: string, sleutel: string) => meld(wie, soort, { titel: vertaalBericht(taalVoor(wie), titel, { los: true }), tekst, vertaald: true, link, sleutel });

export function meldRooster(wie: number, week: string, had: boolean, nu: number) {
  const l = dienstenVan(wie, week > dagHier() ? week : dagHier(), plus(week, 6)), tekst = [...l.slice(0, 3).map((d) => wanneer(d, wie)), ...(l.length > 3 ? [vertaalBericht(taalVoor(wie), `en nog ${l.length - 3}`, { los: true })] : [])].join("; ");
  stuur(wie, "team.rooster", had ? "Je rooster is gewijzigd" : "Je rooster staat klaar", tekst || vertaalBericht(taalVoor(wie), "Je hoeft deze week niet te werken.", { los: true }), `deel/${DEEL}`, `rooster:${week}:${nu}`);
}
/** Alleen wie dan ook echt kan. */
export function meldVrij(l: Dienst[], door: number) {
  for (const m of leden(l[0].rooster)) {
    if (m.id === door) continue; const kan = l.filter((d) => !wegTussen(d.dag, d.dag, m.id).length && !kanNiet(d, m.id) && !dienstenVan(m.id, plus(d.dag, -1), plus(d.dag, 1)).some((x) => raakt(x, d)));
    if (kan.length) stuur(m.id, "team.dienstvrij", kan.length === 1 ? "Er is een dienst vrij" : `Er zijn ${kan.length} diensten vrij`, kan.slice(0, 3).map((d) => wanneer(d, m.id)).join("; "), `deel/${DEEL}`, `rooster:vrij:${kan.map((d) => d.id).sort()[0]}`);
  }
}
export const meldZoekt = (d: Dienst, van: number, aan: number | null) => {
  if (aan !== null) return stuur(aan, "team.dienstvrij", `${naam(van)} vraagt of jij een dienst overneemt`, wanneer(d, aan), `deel/${DEEL}`, `rooster:zoekt:${d.id}:${aan}`);
  for (const m of leden(d.rooster)) if (m.id !== van && !wegTussen(d.dag, d.dag, m.id).length && !kanNiet(d, m.id) && !dienstenVan(m.id, plus(d.dag, -1), plus(d.dag, 1)).some((x) => raakt(x, d))) stuur(m.id, "team.dienstvrij", `${naam(van)} zoekt iemand voor een dienst`, wanneer(d, m.id), `deel/${DEEL}`, `rooster:zoekt:${d.id}`);
};
export const meldVraag = (d: Dienst, naar: number, nu: number) => { for (const id of planners(d.rooster)) if (id !== naar) stuur(id, "team.dienstvraag", `${naam(naar)} wil een dienst overnemen`, wanneer(d, id), `deel/${DEEL}/plan/${d.dag}`, `rooster:vraag:${d.id}:${naar}:${nu}`); };
export function meldOvergenomen(d: Dienst, van: number | null, naar: number, door: number) {
  if (naar !== door) stuur(naar, "team.rooster", "De dienst is voor jou", wanneer(d, naar), `deel/${DEEL}`, `rooster:over:${d.id}:${naar}`);
  if (van !== null && van !== door) stuur(van, "team.rooster", `${naam(naar)} neemt je dienst over`, wanneer(d, van), `deel/${DEEL}`, `rooster:over:${d.id}:${van}`);
}
export const meldNietOver = (d: Dienst, naar: number) => stuur(naar, "team.rooster", "Je krijgt deze dienst niet", wanneer(d, naar), `deel/${DEEL}`, `rooster:nietover:${d.id}:${naar}`);
