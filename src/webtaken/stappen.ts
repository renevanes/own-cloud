/**
 * De stappen van een webtaak: een vaste lijst van dingen die iemand voordeed. Dezelfde lijst werkt op je server (spelen.ts) en op je telefoon (WebtaakRun.java).
 * Er staat nooit een wachtwoord in: een veld waar je iets geheims in typt, wordt geen stap.
 */
import { integer, object, string } from "../apiContract.js";
import { fail } from "../werk/basis.js";
import { domeinGoed } from "../inkoop/websites.js";
import { nooit } from "./nooit.js";

/** Hoe de robot een knop of veld terugvindt (hulp/webtaak-robot.js). */
export interface Doel { rol: "knop" | "link" | "veld" | "keuze" | "vink" | "tekst"; plek: string; nr: number; naam?: string; tekst?: string; label?: string; soort?: string }
export const WELKE = ["deze", "eerste", "alle"] as const;
export const DAGEN = ["vandaag", "gisteren", "maand-begin", "maand-eind", "vorige-begin", "vorige-eind", "jaar-begin"] as const;
export const VORMEN = ["dd-mm-jjjj", "dd/mm/jjjj", "jjjj-mm-dd", "ddmmjjjj"] as const;
export type Stap =
  | { doe: "open"; adres: string }
  | { doe: "klik"; wat: Doel; vraag?: boolean }
  | { doe: "vul"; wat: Doel; tekst?: string; dag?: (typeof DAGEN)[number]; vorm?: (typeof VORMEN)[number]; enter?: boolean; vraag?: boolean }
  | { doe: "kies"; wat: Doel; tekst: string }
  | { doe: "wacht"; tekst: string }
  | { doe: "download"; wat: Doel; welke: (typeof WELKE)[number] }
  | { doe: "lees"; wat: Doel; naam: string };
export const MAX_STAPPEN = 60;

const doel = object({ rol: { enum: ["knop", "link", "veld", "keuze", "vink", "tekst"] }, plek: string(300), nr: integer(-1, 5000), naam: string(60), tekst: string(120), label: string(120), soort: string(30) }, ["rol", "plek", "nr"]);
const vast = (w: string) => ({ const: w }), ja = { type: "boolean" };
export const stappenSchema = { type: "array", maxItems: MAX_STAPPEN, items: { oneOf: [
  object({ doe: vast("open"), adres: string(1000) }, ["doe", "adres"]), object({ doe: vast("klik"), wat: doel, vraag: ja }, ["doe", "wat"]),
  object({ doe: vast("vul"), wat: doel, tekst: string(1000), dag: { enum: [...DAGEN] }, vorm: { enum: [...VORMEN] }, enter: ja, vraag: ja }, ["doe", "wat"]), object({ doe: vast("kies"), wat: doel, tekst: string(200) }, ["doe", "wat", "tekst"]),
  object({ doe: vast("wacht"), tekst: { ...string(200), minLength: 1 } }, ["doe", "tekst"]), object({ doe: vast("download"), wat: doel, welke: { enum: [...WELKE] } }, ["doe", "wat", "welke"]),
  object({ doe: vast("lees"), wat: doel, naam: { ...string(60), minLength: 1 } }, ["doe", "wat", "naam"]),
] } };

/** Een adres dat iemand mag openen. In een test staat de website op .test (of op localhost, voor de proef op een telefoon), zonder slot. */
export const open = { test: false };
const proef = (h: string) => open.test && /(\.test|^localhost)$/.test(h);
export function adres(s: string): string {
  const t = s.trim(); let u: URL; try { u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`); } catch { throw fail(400, "Dit adres klopt niet. Vul het in zoals het in de browser staat."); }
  if (proef(u.hostname)) { u.protocol = "http:"; return u.href; }
  if (u.protocol === "http:") u.protocol = "https:";
  domeinGoed(u.href); // controleert ook het adres zelf
  if (nooit(u.hostname)) throw fail(400, "Op deze website doet Eigen Cloud nooit iets voor je. Dat geldt voor banken, betalen en DigiD.");
  return u.href;
}
export const siteVan = (a: string) => (proef(new URL(a).hostname) ? new URL(a).hostname : domeinGoed(a));
/** Wat er in een adres staat om binnen te komen, hoort niet in een stap. */
export function zonderSleutel(a: string): string { const u = new URL(a); for (const k of [...u.searchParams.keys()]) if (/code|state|token|session|ticket|nonce|auth|sid$|key|secret|hash/i.test(k)) u.searchParams.delete(k); u.hash = /token|code=/i.test(u.hash) ? "" : u.hash; return u.href.slice(0, 1000); }

export function stappenGoed(l: Stap[]): Stap[] {
  if (l.length && l[0].doe !== "open") throw fail(400, "De eerste stap moet een pagina openen.");
  return l.map((s) => (s.doe === "open" ? { ...s, adres: adres(s.adres) } : s.doe === "vul" && s.dag ? { ...s, tekst: undefined, vorm: s.vorm ?? "dd-mm-jjjj" } : s));
}

/** De datum die op dit moment bij een stap hoort. `dag` is vandaag bij de gebruiker, als jjjj-mm-dd. */
export function datum(welke: (typeof DAGEN)[number], vorm: (typeof VORMEN)[number], dag: string): string {
  const [j, m, d] = dag.split("-").map(Number), op = { vandaag: [j, m - 1, d], gisteren: [j, m - 1, d - 1], "maand-begin": [j, m - 1, 1], "maand-eind": [j, m, 0], "vorige-begin": [j, m - 2, 1], "vorige-eind": [j, m - 1, 0], "jaar-begin": [j, 0, 1] }[welke];
  const [jj, mm, dd] = new Date(Date.UTC(op[0], op[1], op[2])).toISOString().slice(0, 10).split("-");
  return { "dd-mm-jjjj": `${dd}-${mm}-${jj}`, "dd/mm/jjjj": `${dd}/${mm}/${jj}`, "jjjj-mm-dd": `${jj}-${mm}-${dd}`, ddmmjjjj: `${dd}${mm}${jj}` }[vorm];
}
