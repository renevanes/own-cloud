/**
 * Berichten die de server zelf maakt (een foutmelding, de gezondheidscontrole, een melding) in de taal van wie ze leest. De code
 * maakt gewoon de Nederlandse zin; hier zoeken we hem terug in de vertalingen van src/. Zit er een waarde in ("Je hebt al 20
 * links"), dan past hij op het patroon "Je hebt al {0} links".
 */
import type { FastifyInstance } from "fastify";
import { vertaalHtml } from "./bron.js";
import { BASIS, boek, streek, TALEN, taalVan } from "./index.js";

interface Patroon { re: RegExp; naar: string; woorden: number; lengte: number;
  /** Begint met een waarde ("{0} op {1}"): past dan op bijna elke lange zin. */
  open: boolean }
interface Woordenboek { heel: Map<string, string>; patronen: Patroon[]; datum: Map<string, string> }

const boeken = new Map<string, Woordenboek>();
/** Namen van dagen en maanden die in een zin kunnen zijn ingevuld, kort en lang. */
export function datums(taal: string): Map<string, string> {
  const uit = new Map<string, string>(), namen = (s: string, o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat(s, { ...o, timeZone: "UTC" }).formatToParts(d).find((p) => p.type === "weekday" || p.type === "month")?.value ?? "";
  for (const wijze of ["long", "short"] as const) for (let i = 0; i < 12; i++) {
    for (const [o, d] of [[{ weekday: wijze }, new Date(Date.UTC(2026, 0, 4 + i))], [{ month: wijze, day: "numeric" }, new Date(Date.UTC(2026, i, 5))]] as [Intl.DateTimeFormatOptions, Date][]) uit.set(namen("nl-NL", o, d), namen(streek(taal), o, d));
  }
  // "23 december om 18:39"
  uit.set("om", new Intl.DateTimeFormat(streek(taal), { dateStyle: "long", timeStyle: "short" }).formatToParts(new Date(0)).find((p, i, a) => p.type === "literal" && a[i + 1]?.type === "hour")?.value.trim() || "om");
  return uit;
}
function woordenboek(taal: string): Woordenboek {
  let w = boeken.get(taal);
  if (w) return w;
  w = { heel: new Map(), patronen: [], datum: datums(taal) };
  for (const [bestand, m] of boek(taal).perBestand) if (/^(src|motor)\//.test(bestand)) for (const [k, v] of m) if (!w.heel.has(k)) {
    w.heel.set(k, v);
    if (!/\{\d+\}/.test(k)) continue;
    const vast = k.replace(/\{\d+\}/g, " "), woorden = vast.match(/\p{L}{2,}/gu)?.length ?? 0;
    if (!woorden) continue;
    // Bij gelijke woorden zijn hoofdletters en leestekens van de vaste tekst doorslaggevend; de waarden mogen alles zijn.
    const re = new RegExp(`^${k.split(/(\{\d+\})/).map((s, i) => (i % 2 ? "([\\s\\S]*?)" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s"))).join("")}$`, "u");
    w.patronen.push({ re, naar: v, woorden, lengte: vast.length, open: /^\{\d+\}/.test(k) });
  }
  w.patronen.sort((a, b) => b.lengte - a.lengte); // de langste zin past het precieste
  boeken.set(taal, w);
  return w;
}

/** Een ingevulde waarde: een getal of datum in de notatie van de taal, een woord ("dagen"), of weer een zin. */
function waarde(taal: string, s: string, diep: number): string {
  const kern = s.trim();
  if (!kern) return s;
  if (/\d/.test(kern) && kern.length < 60) {
    const w = woordenboek(taal), punt = !(1.5).toLocaleString(streek(taal)).includes(",");
    let t = kern.replace(/\p{L}+/gu, (x) => w.datum.get(x) ?? x);
    if (punt && /^\D{0,3}\d{1,3}(?:\.\d{3})*(?:,\d+)?(?:\s?[\p{L}%/ ]{0,20})?$/u.test(t)) t = t.replace(/[.,]/g, (c) => (c === "," ? "." : ","));
    t = t.replace(/(?<=^\d[\d.,]* )\p{L}+$/u, (x) => w.heel.get(x) ?? x); // "21 minuten"
    if (t !== kern) return s.replace(kern, () => t);
  }
  return s.replace(kern, () => zoek(taal, kern, true, diep + 1));
}

/** "opslag gekoppeld": staat in de vertalingen als "Opslag gekoppeld". */
const klein = (s?: string) => s && s[0].toLowerCase() + s.slice(1);

/** `los`: ook korte teksten en patronen ("Naar {0}"). Alleen waar zeker geen gegevens van iemand staan. */
function zoek(taal: string, s: string, los: boolean, diep: number): string {
  const w = woordenboek(taal), heel = w.heel.get(s);
  if (heel !== undefined && (los || /\S\s\S/.test(s))) return heel;
  if (diep > 4 || s.length > 4000 || !/\p{L}{2}/u.test(s)) return s;
  for (const p of w.patronen) {
    if (p.lengte > s.length + 20 || (p.woorden < 3 && (!los || (p.open && s.length > 60)))) continue;
    const m = p.re.exec(s);
    if (m) return p.naar.replace(/\{(\d+)\}/g, (_h, n) => waarde(taal, m[Number(n) + 1] ?? "", diep));
  }
  // Een opsomming in een ingevulde waarde: "voornaam, achternaam".
  if (diep && !/[.!?]/.test(s) && s.includes(", ")) { const d = s.split(", ").map((x) => w.heel.get(x) ?? klein(w.heel.get(x[0]?.toUpperCase() + x.slice(1)))); if (d.every((x) => x !== undefined)) return d.join(", "); }
  // Twee zinnen achter elkaar: elk apart.
  const delen = s.split(/((?<=[.;:!?])\s+|\n+| · )/);
  return delen.length > 1 ? delen.map((d, i) => (i % 2 ? d : zoek(taal, d, los, diep + 1))).join("") : s;
}

export function vertaalBericht(taal: string, tekst: string, { los = false } = {}): string {
  if (taal === BASIS || !TALEN.includes(taal) || !tekst) return tekst;
  const kern = tekst.trim();
  return kern ? tekst.replace(kern, () => zoek(taal, kern, los, 0)) : tekst;
}

/**
 * Een tekst (of met `html` een pagina) waarin ook iets van een mens staat: een naam, een onderwerp, een antwoord. `maak` krijgt een
 * functie die zo'n stuk inpakt; dat komt er precies zo weer uit.
 */
export function vertaalOm(taal: string, maak: (vast: (s: string) => string) => string, { html = false } = {}): string {
  if (taal === BASIS) return maak((s) => s);
  const stukken: string[] = [], tekst = maak((s) => String.fromCharCode(0xe000 + stukken.push(s) - 1));
  return (html ? vertaalPagina(taal, tekst) : vertaalBericht(taal, tekst, { los: true })).replace(/[\ue000-\uefff]/g, (c) => stukken[c.charCodeAt(0) - 0xe000] ?? c);
}
/** Een los bedrag of een losse datum ("€ 24,95", "5 maart 2026") zoals de taal die schrijft. */
export const vertaalWaarde = (taal: string, s: string) => (taal === BASIS ? s : waarde(taal, s, 0));

/** Velden met tekst van de server zelf, in elk antwoord. */
const ALTIJD = new Set(["error", "blocked", "reason", "refusal", "help", "uitleg", "fout", "last_error", "lastError", "apparaat", "statusLabel", "statusLabels", "roleLabel", "soortLabel"]);
/** Antwoorden zonder post, namen of notities van mensen; daar zijn ook de titels van de server. */
const EIGEN = /^\/api\/(?:health|bewaking|achtergrond|centraallog|kosten|fotozoeken|betekenis|security(?:\/check|\/log)?$|meldingen\/instellingen|assistent(?:\/(?:spraak)?model)?$|cluster|mail-kopie|mailklaar|gmail|import|aanbieders|timemachine$|push|inrichten$|verband$|capabilities|gebruik$|doen(?:\/weg)?$)/;
const NAMEN = new Set(["title", "titel", "group", "label", "naam", "name", "detail", "message", "tekst", "note", "action", "city", "onderdeel", "text", "wat", "kosten", "vat", "where", "title", "waarom", "owner", "keyHelp", "hint", "country", "blockers", "steps", "missing", "waarde", "nu", "kort"]);
/** Een overzicht { mail: "Mail", fotos: "Foto's" }: links een naam voor de app zelf, rechts wat er op het scherm staat. In een lijst onder zo'n veld staan de namen los, en die blijven zoals ze zijn. */
const OVERZICHT = new Set(["onderdelen", "statusLabels"]);

function vertaald(taal: string, v: unknown, eigen: boolean, veld = ""): unknown {
  // Een ander veld van een eigen route: alleen hele zinnen, want er kan ook een sleutel of adres in staan.
  if (typeof v === "string") { const los = ALTIJD.has(veld) || (eigen && NAMEN.has(veld)); return los || eigen ? vertaalBericht(taal, v, { los }) : v; }
  if (Array.isArray(v)) return v.map((x) => vertaald(taal, x, eigen, OVERZICHT.has(veld) ? "" : veld));
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" && OVERZICHT.has(veld) && (eigen || ALTIJD.has(veld)) ? vertaalBericht(taal, x, { los: true }) : vertaald(taal, x, eigen, k)]));
  return v;
}

/**
 * Alle antwoorden van de cloud in de taal van het verzoek. Voor de routes aanroepen. `eigen`: de routes zonder gegevens van
 * mensen (de console heeft die nergens; daar is het elke route).
 */
export function taalBerichten(app: FastifyInstance, eigen = EIGEN) {
  // Zonder async: een route die na een foutmelding gewoon stopt (`httpError(…); return;`), zou anders nog een tweede, leeg antwoord sturen.
  app.addHook("preSerialization", (req, _reply, payload, klaar) => {
    const taal = taalVan(req);
    klaar(null, taal === BASIS ? payload : vertaald(taal, payload, eigen.test(req.url.split("?")[0])));
  });
}

/** Een pagina die de server zelf maakt (het herstelblad), nadat alles is ingevuld. */
export const vertaalPagina = (taal: string, html: string) => taal === BASIS ? html
  : vertaalHtml(html, (s) => { const t = vertaalBericht(taal, s, { los: true }); return t === s ? undefined : t; }, taal);
