/**
 * Wat je cloud zelf doet, en wat hij eerst vraagt (blok Wat je cloud zelf doet, web/features/vanzelf.js).
 *
 * Eén keuze voor alles (de stand), en per handeling mag de eigenaar daarvan afwijken. Wie iets gaat doen roept `mag` aan; moet het eerst
 * gevraagd worden, dan komt er een vraag op het scherm en een melding, en geeft `mag` pas ja na een ja of als de afgesproken tijd om is.
 * Voorgoed wissen, de firewall openzetten en boven je budget gaan horen hier niet bij: dat doet je cloud nooit uit zichzelf.
 *
 * Bijwerken had al een eigen instelling (update_mode). Die blijft de baas, ook voor een server met een oudere versie die nu leidt.
 */
import { meld } from "../meldingen/index.js";
import { registreerSoort, type Rij } from "../meldingen/soorten.js";
import { getSetting } from "../db.js";
import { OWNER_ID } from "../users.js";
import { profielId } from "../cluster/afweging.js";

/** De sleutel is vraag:<id van de vraag>:<wanneer>. */
const vraagNu = ({ sleutel }: Rij) => {
  const id = sleutel?.replace(/^vraag:/, "").replace(/:\d+$/, ""), q = vragen({ getSetting, setSettingRaw: () => {} }).find((x) => x.id === id);
  return !q ? { klaar: true, tekst: "Je antwoord is niet meer nodig." } : !q.antwoord ? { klaar: false, tekst: "Je cloud wacht op je antwoord." } : { klaar: true, tekst: q.antwoord === "ja" ? "Je zei al ja." : "Je zei al nee." };
};
registreerSoort({ id: "cloud.vraag", onderdeel: "cloud", naam: "Je cloud vraagt of iets mag", uitleg: "Alleen voor onderhoud waarvan je koos dat je cloud het eerst vraagt.", eigenaar: true, techniek: true,
  doen: ["Lees wat je cloud wil doen.", "Zeg ja of nee. Bij de vraag staat of hij ook zonder antwoord verdergaat."], knop: "Antwoord geven", nu: vraagNu });
registreerSoort({ id: "cloud.onderhoud", onderdeel: "cloud", naam: "Je cloud deed zelf onderhoud", uitleg: "Alleen voor onderhoud waarvan je koos dat je er bericht van wilt.", eigenaar: true, techniek: true, standaard: { belang: "stil" },
  doen: ["Je hoeft niets te doen, het is al gebeurd.", "Wil je dat je cloud dit eerst vraagt, of er niets over zegt? Dat kies je bij Wat je cloud zelf doet."], knop: "Naar Bewaking" });

export type Stand = "regel" | "ingrepen" | "alles";
export type Wijze = "stil" | "bericht" | "vraag";
/** `na`: na zoveel uur zonder antwoord doet je cloud het toch; 0 = altijd op je antwoord wachten. */
export interface Keuze { wijze: Wijze; na: number }
export const STANDEN: Stand[] = ["regel", "ingrepen", "alles"], WIJZEN: Wijze[] = ["stil", "bericht", "vraag"], NA = [0, 4, 24, 72];
/** `ingreep`: hierbij wordt een server gewist of vervangen. */
export const ACTIES = { bijwerken: { ingreep: false }, herstarten: { ingreep: false }, vervangen: { ingreep: true }, schoonmaken: { ingreep: true } } as const;
export type ActieId = keyof typeof ACTIES;
/** `wissen` is geen keuze: iets voorgoed weggooien wordt altijd gevraagd. */
export type VraagId = ActieId | "wissen";

/** Alleen wat hier nodig is, zodat het ook met een nagebootste cloud te proberen is. */
export interface Bron { getSetting(k: string): string | undefined; setSettingRaw(k: string, v: string): void }
interface Bewaard { stand?: Stand; eigen?: Partial<Record<ActieId, Keuze>> }
export interface Vraag { id: string; actie: VraagId; titel: string; tekst: string; sinds: number; antwoord?: "ja" | "nee"; altijd?: boolean }

const INST = "onderhoud", VRAGEN = "onderhoud_vragen", UUR = 3600_000, BEWAAR = 30 * 24 * UUR;
function json<T>(s: string | undefined, leeg: T): T { try { return s ? JSON.parse(s) as T : leeg; } catch { return leeg; } }
const bewaard = (b: Bron) => json<Bewaard>(b.getSetting(INST), {});

/** Zonder eigen keuze volgt de stand uit je profiel. Zonder profiel blijft het zoals het altijd was: vanzelf. */
export const uitProfiel = (b: Bron): Stand => { const id = json<{ profiel?: string } | null>(b.getSetting("plaats_voorkeur"), null)?.profiel; return id && profielId(id) === "veilig" ? "ingrepen" : "regel"; };
export const gekozen = (b: Bron) => bewaard(b).stand ?? null;
export const stand = (b: Bron): Stand => gekozen(b) ?? uitProfiel(b);
export function standaard(s: Stand, a: ActieId): Keuze {
  if (s === "alles") return { wijze: "vraag", na: 0 };
  if (!ACTIES[a].ingreep) return { wijze: "stil", na: 0 };
  return s === "regel" ? { wijze: "bericht", na: 0 } : { wijze: "vraag", na: 24 };
}
export function keuze(b: Bron, a: ActieId): Keuze {
  const { eigen } = bewaard(b), k = eigen?.[a] ?? standaard(stand(b), a);
  if (a !== "bijwerken") return k;
  const mode = b.getSetting("update_mode") || "auto";
  return mode === "auto" ? (k.wijze === "vraag" ? { wijze: "stil", na: 0 } : k) : { wijze: "vraag", na: mode === "melden" && k.wijze === "vraag" ? k.na : 0 };
}
/** Hoeveel er gevraagd wordt; lager is losser. */
export const streng = (k: Keuze) => (k.wijze === "vraag" ? (k.na ? 10 + k.na : 1000) : k.wijze === "bericht" ? 1 : 0);

/** De stand kiezen wist wat je per handeling koos; zonder stand verandert alleen die ene handeling. */
export function nieuweKeuzes(b: Bron, w: { stand?: Stand; actie?: ActieId; wijze?: Wijze; na?: number }): Record<ActieId, Keuze> {
  const uit = {} as Record<ActieId, Keuze>;
  for (const a of Object.keys(ACTIES) as ActieId[]) uit[a] = w.stand ? standaard(w.stand, a) : keuze(b, a);
  if (w.actie && w.wijze) uit[w.actie] = { wijze: w.wijze, na: w.wijze === "vraag" ? w.na ?? 0 : 0 };
  return uit;
}
export function bewaar(b: Bron, w: { stand?: Stand; actie?: ActieId }, nieuw: Record<ActieId, Keuze>) {
  const nu = bewaard(b);
  b.setSettingRaw(INST, JSON.stringify(w.stand ? { stand: w.stand } : { ...nu, stand: stand(b), eigen: { ...nu.eigen, [w.actie!]: nieuw[w.actie!] } }));
  const mode = b.getSetting("update_mode") || "auto", wil = nieuw.bijwerken.wijze !== "vraag" ? "auto" : mode === "uit" ? "uit" : "melden";
  if (wil !== mode) b.setSettingRaw("update_mode", wil);
}

export const vragen = (b: Bron) => json<Vraag[]>(b.getSetting(VRAGEN), []);
const zetVragen = (b: Bron, l: Vraag[]) => b.setSettingRaw(VRAGEN, JSON.stringify(l));

/** Mag dit nu? `sleutel` hoort bij deze ene keer (deze server, deze versie): een ja geldt niet voor de volgende. */
export function mag(b: Bron, actie: VraagId, v: { sleutel: string; titel: string; tekst: string; /** Vragen, wat de eigenaar ook koos. */ altijd?: boolean }, nu = Date.now()): boolean {
  const k: Keuze = actie === "wissen" || v.altijd ? { wijze: "vraag", na: 0 } : keuze(b, actie), id = `${actie}:${v.sleutel}`;
  const alle = vragen(b), q = alle.find((x) => x.id === id);
  if (k.wijze !== "vraag") { if (q) klaar(b, id); return true; }
  if (q && !q.antwoord && v.altijd && !q.altijd) { q.altijd = true; q.tekst = v.tekst; zetVragen(b, alle); }
  if (q) return q.antwoord ? q.antwoord === "ja" : k.na > 0 && nu - q.sinds >= k.na * UUR;
  zetVragen(b, [...alle.filter((x) => nu - x.sinds < BEWAAR && !(actie === "bijwerken" && x.actie === actie)), { id, actie, titel: v.titel, tekst: v.tekst, sinds: nu, ...(v.altijd ? { altijd: true } : {}) }]);
  meld(OWNER_ID, "cloud.vraag", { titel: v.titel, tekst: v.tekst, link: "instellingen/vanzelf", sleutel: `vraag:${id}:${nu}`, nietDelen: actie === "wissen" || v.altijd });
  return false;
}
export function antwoord(b: Bron, id: string, ja: boolean): Vraag | null {
  const alle = vragen(b), q = alle.find((x) => x.id === id && !x.antwoord);
  if (!q) return null;
  q.antwoord = ja ? "ja" : "nee";
  zetVragen(b, alle);
  return q;
}
/** Na hoeveel uur zonder antwoord het toch doorgaat; 0 = nooit. */
export const wachttijd = (b: Bron, v: Vraag) => (v.actie === "wissen" || v.altijd ? 0 : keuze(b, v.actie).na);
/** Het speelt niet meer (gedaan, of vanzelf opgelost): de vraag mag weg. `begin` = het begin van het id. */
export function klaar(b: Bron, begin: string) {
  const alle = vragen(b), over = alle.filter((x) => !x.id.startsWith(begin));
  if (over.length !== alle.length) zetVragen(b, over);
}
/** Bericht achteraf, als de eigenaar dat bij deze handeling wil. Ging het door omdat er geen antwoord kwam, dan ook. */
export function vertel(b: Bron, actie: ActieId, v: { sleutel: string; titel: string; tekst: string }) {
  if (keuze(b, actie).wijze !== "stil") meld(OWNER_ID, "cloud.onderhoud", { titel: v.titel, tekst: v.tekst, link: "instellingen/bewaking", sleutel: `gedaan:${actie}:${v.sleutel}` });
}
