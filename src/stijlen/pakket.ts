// taal: niet vertalen (meldingen voor wie een stijl maakt; ze staan alleen in het logboek)
/**
 * Een stijl is een los pakket: een map met een beschrijving (stijl.json), opmaak, een lettertype en een voorbeeld. Geen code: een stijl zegt alleen
 * welke bouwstenen van de app hij gebruikt (`vormen`) en hoe die eruitzien. Zo kan een stijl nooit bij je gegevens, en hoef je om er een te maken de app
 * niet te kennen. Hier wordt nagekeken of een pakket klopt; dat geldt voor de stijlen die bij de cloud zitten en voor wat er later los bij komt.
 * Uitleg voor wie er een maakt: stijlen/LEESMIJ.md.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Welke vormen de app kan tekenen (web/shared/bouwstenen.js). Een hoger getal = er kwam een bouwsteen bij die een stijl nodig kan hebben. */
export const BOUWSTENEN = 6;
export const VORMEN = {
  dag: ["rug", "balken", "wijzerplaat", "koers", "halten", "plan", "guilloche", "ramen"],
  cijfers: ["staafjes", "getallen", "klokjes", "lijntjes", "halten", "maten", "rozetten", "ramen"],
  post: ["staafjes", "balken", "wijzerplaat", "koers", "halten", "maten", "guilloche", "ramen"],
} as const;
const HOEKEN = ["recht", "gewoon", "rond"];

/**
 * De opbouw van een stijl: welke stukken er op een scherm staan en waar. Een stuk is een onderdeel van de app dat zichzelf tekent (web/stukken/, één bestand
 * per stuk); de stijl zegt alleen welke hij neemt en hoe ze staan, per scherm en apart voor telefoon en computer. Laat een stijl een scherm weg, dan is dat
 * zoals het altijd was. Iemand kan per scherm de opbouw van een andere stijl kiezen (src/indeling.ts). Uitleg: stijlen/LEESMIJ.md, "Opbouw".
 */

/**
 * Waar iets staat: de naam van een stuk, een paar stukken samen op één vel, of een vak met meer erin: een `la` die je van onderaf omhoog trekt, een `rol` die de
 * hoogte krijgt die over is en zelf schuift, of `naast`, waarin alles naast elkaar staat. Vakken mogen in elkaar.
 */
export type Plek = string | string[] | { la: Plek[] } | { rol: Plek[] } | { naast: Plek[] };
export interface Opbouw {
  /** Op de telefoon alles onder elkaar op één scherm; op de computer kolommen, met `breed` hoeveel ruimte elk krijgt. `titel`: op de telefoon staat bovenaan de datum in plaats van "Vandaag", voluit of kort. */
  vandaag?: { titel?: "datum" | "dag"; telefoon: Plek[]; boven?: Plek[]; computer: { breed: number; stukken: Plek[] }[] };
  /** `naast`: naast een geopende mail, als het scherm breed genoeg is. `boven`: boven de berichten in je inbox. */
  mail?: { naast?: string[]; boven?: string[] };
  /** Onder een geopende mail; blijft staan terwijl je leest. */
  bericht?: { onder: string[] };
  /** De balk met knoppen, zie BALK. */
  balk?: { telefoon?: (typeof BALK.telefoon)[number]; computer?: (typeof BALK.computer)[number] };
  /** Achter alle schermen het licht van de dag: heel zacht, en het loopt mee met de tijd. Dit hoort bij de stijl zelf en is niet los te kiezen. */
  achter?: (typeof ACHTER)[number];
}
/** Overal komt er een knop Nieuw bij, behalve bij `zoek`: dat is één veld om iets te zoeken of te doen. `zweeft`: los van de rand. `breed`: namen naast de iconen, `boven`: een rij bovenaan. */
export const BALK = { telefoon: ["plus", "zweeft", "zoek"], computer: ["plus", "breed", "boven", "zoek"] } as const;
/** `licht`: het licht van de dag. De andere zijn een foto die iemand zelf kiest: zoals hij is, altijd donker met witte letters, in één kleur (die van het thema), of in het vak van het stuk `zicht` (web/features/achterfoto.js). */
export const ACHTER = ["licht", "foto", "foto-donker", "foto-tint", "foto-vak"] as const;
export const SCHERMEN = ["vandaag", "mail", "bericht", "balk"] as const;
/** De stukken per plaats waar ze op passen; dezelfde als in web/stukken (test/opbouw.test.ts). `rest` is wat iemand zelf op Vandaag zette en nog nergens staat. */
export const STUKKEN = {
  vandaag: ["daarna", "dagbalk", "datum", "groet", "later", "lucht", "postgetal", "postlijst", "programma", "rest", "straks", "takengetal", "tijdlijn", "uren", "vrij", "wacht", "week", "zicht", "zin"],
  mail: ["dagbalk", "programma", "tijdlijn", "week"], boven: ["eerst"], bericht: ["acties", "antwoord"],
} as const;

/** Wat er mis is met een opbouw, of null. */
export function opbouwFout(o: unknown): string | null {
  const ding = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x), alleen = (x: Record<string, unknown>, ...velden: string[]) => Object.keys(x).every((k) => velden.includes(k));
  if (!ding(o) || !Object.keys(o).length || !alleen(o, ...SCHERMEN, "achter")) return "opbouw noemt een scherm dat niet bestaat";
  const gezien = new Set<string>(), lijst = (l: unknown): l is unknown[] => Array.isArray(l) && l.length > 0 && l.length <= 8, eenVan = (x: unknown, namen: readonly string[]) => x === undefined || namen.includes(x as string);
  const rij = (soort: keyof typeof STUKKEN, l: unknown): boolean => lijst(l) && l.every((s) => typeof s === "string" && (STUKKEN[soort] as readonly string[]).includes(s) && !gezien.has(s) && gezien.add(s));
  /** Hooguit drie vakken diep; anders is het op geen scherm meer te lezen. */
  const plekken = (l: unknown, diep = 0): boolean => lijst(l) && diep < 4 && l.every((p) => (typeof p === "string" ? rij("vandaag", [p]) : ding(p) ? Object.keys(p).length === 1 && alleen(p, "la", "rol", "naast") && plekken(Object.values(p)[0], diep + 1) : rij("vandaag", p)));
  if (o.vandaag !== undefined) {
    if (!ding(o.vandaag) || !alleen(o.vandaag, "titel", "telefoon", "boven", "computer") || !eenVan(o.vandaag.titel, ["datum", "dag"])) return "opbouw van vandaag klopt niet";
    gezien.clear(); if (!plekken(o.vandaag.telefoon)) return "opbouw van vandaag op de telefoon klopt niet";
    gezien.clear(); const k = o.vandaag.computer; if (o.vandaag.boven !== undefined && !plekken(o.vandaag.boven)) return "opbouw van vandaag op de computer klopt niet";
    if (!Array.isArray(k) || !k.length || k.length > 4 || !k.every((x) => ding(x) && alleen(x, "breed", "stukken") && typeof x.breed === "number" && x.breed >= 1 && x.breed <= 12 && plekken(x.stukken))) return "opbouw van vandaag op de computer klopt niet";
  }
  gezien.clear();
  if (o.mail !== undefined && !(ding(o.mail) && Object.keys(o.mail).length && alleen(o.mail, "naast", "boven") && (o.mail.naast === undefined || rij("mail", o.mail.naast)) && (o.mail.boven === undefined || rij("boven", o.mail.boven)))) return "opbouw van mail klopt niet";
  if (o.bericht !== undefined && !(ding(o.bericht) && alleen(o.bericht, "onder") && rij("bericht", o.bericht.onder))) return "opbouw van bericht klopt niet";
  if (o.balk !== undefined && !(ding(o.balk) && alleen(o.balk, "telefoon", "computer") && eenVan(o.balk.telefoon, BALK.telefoon) && eenVan(o.balk.computer, BALK.computer))) return "opbouw van de balk klopt niet";
  return eenVan(o.achter, ACHTER) ? null : `achter is ${ACHTER.join(", ")} of niets`;
}

export interface Stijl {
  id: string; naam: string; /** Eigen telling, los van de versie van je cloud. */ versie: number; /** Vanaf welke BOUWSTENEN hij werkt. */ bouwstenen: number;
  /** Eén zin, per taal. */ over: Record<string, string>; /** Wat deze versie beter maakt, ook één zin. */ nieuw?: Record<string, string>;
  /** De eigen kleuren, zoals een thema in web/shared/stijl.js. Kiest iemand een thema, dan gelden die kleuren op de vormen van deze stijl. */
  kleur: { h: number; c: number; kleur: string; /** Voor wat eruit springt in een tekening. */ tweede?: string };
  /** Het vlak bovenaan een scherm: "kleur" is de volle kleur, getallen zijn een donkere tint ervan (helderheid en sterkte). Zonder is er geen vlak. */
  held?: "kleur" | { l: number; c: number }; /** De bovenbalk op de telefoon heeft de kleur van dat vlak; de statusbalk van je telefoon wordt dan ook zo. */ boven?: boolean;
  /** Van zichzelf donker, ook overdag. Wie bij Weergave licht of donker koos, houdt dat. */ stand?: "donker";
  hoeken?: string; /** De naam van het lettertype in stijl.css. */ letter?: string;
  vormen: Partial<Record<keyof typeof VORMEN, string>>;
  /** Hoe de schermen zijn opgebouwd, als dat anders is dan gewoon. */ opbouw?: Opbouw;
}
export type Bestanden = Map<string, Buffer>;
export interface Pakket { stijl: Stijl; bestanden: Bestanden; /** Verandert mee met de inhoud, dus een toestel kan alles bewaren onder dit adres. */ pad: string }

export const SOORT: Record<string, string> = { css: "text/css; charset=utf-8", woff2: "font/woff2", svg: "image/svg+xml", webp: "image/webp", txt: "text/plain; charset=utf-8" };
/** De Android-app laat alleen zo'n naam door (ThemaRegel.java). */
const NAAM = /^[a-z]{3,12}$/, BESTAND = /^[a-z0-9-]+\.(css|woff2|svg|webp|txt)$/, MAX = 400_000;

/** Wat er mis is met een pakket, of null. */
export const fout = (id: string, s: Stijl, bestanden: Bestanden): string | null => beschrijvingFout(id, s) ?? bestandenFout(id, bestanden);

export function beschrijvingFout(id: string, s: Stijl): string | null {
  const tekst = (w: unknown, max: number) => typeof w === "string" && w.length > 0 && w.length <= max && !/[<>"\\]/.test(w), getal = (w: unknown, van: number, tot: number) => typeof w === "number" && w >= van && w <= tot, hex = (w: unknown) => typeof w === "string" && /^#[0-9a-f]{6}$/.test(w);
  if (!NAAM.test(id) || s?.id !== id) return "de naam van de map en id in stijl.json moeten gelijk zijn, met kleine letters";
  const perTaal = (w: unknown) => !!w && typeof w === "object" && tekst((w as Record<string, unknown>).nl, 140) && Object.values(w).every((t) => tekst(t, 140));
  if (!tekst(s.naam, 30) || !perTaal(s.over) || (s.nieuw !== undefined && !perTaal(s.nieuw))) return "naam, over of nieuw klopt niet";
  if (!Number.isInteger(s.versie) || s.versie < 1 || !Number.isInteger(s.bouwstenen)) return "versie en bouwstenen zijn hele getallen";
  if (!getal(s.kleur?.h, 0, 360) || !getal(s.kleur.c, 0, 3) || !hex(s.kleur.kleur) || (s.kleur.tweede !== undefined && !hex(s.kleur.tweede))) return "kleur klopt niet";
  if (s.held !== undefined && s.held !== "kleur" && !(getal(s.held?.l, 0, 0.5) && getal(s.held.c, 0, 0.3))) return "held klopt niet";
  if (s.boven !== undefined && !(s.boven === true && s.held)) return "boven kan alleen met een held";
  if (s.stand !== undefined && s.stand !== "donker") return "stand is donker of niets";
  if (s.hoeken !== undefined && !HOEKEN.includes(s.hoeken)) return "hoeken klopt niet";
  if (s.letter !== undefined && !/^[A-Za-z0-9 ]{1,40}$/.test(s.letter)) return "letter klopt niet";
  for (const [soort, vorm] of Object.entries(s.vormen ?? {})) if (!(VORMEN as Record<string, readonly string[]>)[soort]?.includes(vorm)) return `de vorm ${soort}: ${vorm} bestaat niet`;
  return s.opbouw === undefined ? null : opbouwFout(s.opbouw);
}
function bestandenFout(id: string, bestanden: Bestanden): string | null {
  if (!bestanden.has("stijl.css")) return "stijl.css ontbreekt";
  let samen = 0; for (const [naam, data] of bestanden) { samen += data.length; if (!BESTAND.test(naam)) return `${naam} hoort niet in een stijl`; }
  if (samen > MAX) return `een stijl is hooguit ${MAX / 1000} kB`;
  return opmaakFout(id, bestanden);
}

/** Opmaak haalt niets van buiten de eigen map, en raakt alleen de app zolang deze stijl gekozen is. */
function opmaakFout(id: string, bestanden: Bestanden): string | null {
  const css = bestanden.get("stijl.css")!.toString().replace(/\/\*[\s\S]*?\*\//g, "");
  if (/@import|expression\(|image-set\(|src\(/i.test(css)) return "de opmaak haalt iets op een manier die niet mag";
  for (const [, , adres] of css.matchAll(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi)) if (!bestanden.has(adres) && !/^data:image\/svg\+xml[,;]/.test(adres) && !/^#[\w-]+$/.test(adres)) return `de opmaak haalt ${adres}, en dat zit niet in de map`;
  let diep = 0, begin = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{" && !diep++) { const kop = css.slice(begin, i).trim(); if (kop !== `:root[data-skin=${id}]` && !kop.startsWith("@font-face") && !kop.startsWith("@keyframes")) return `"${kop.slice(0, 60)}" hoort binnen :root[data-skin=${id}] { … }`; }
    if (css[i] === "}" && !--diep) begin = i + 1;
    if (diep < 0) return "er staat een } te veel in de opmaak";
  }
  return diep ? "er mist een } in de opmaak" : null;
}

export function maakPakket(stijl: Stijl, bestanden: Bestanden): Pakket {
  const hash = crypto.createHash("sha256").update(JSON.stringify(stijl)); for (const [naam, data] of [...bestanden].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${naam}\0${data.length}\0`).update(data);
  return { stijl, bestanden, pad: `/stijlen/${stijl.id}/${stijl.versie}-${hash.digest("hex").slice(0, 10)}` };
}

const keur = (id: string, stijl: Stijl, bestanden: Bestanden): Pakket => { const mis = fout(id, stijl, bestanden); if (mis) throw new Error(`stijl ${id}: ${mis}`); return maakPakket(stijl, bestanden); };
/** Een pakket uit een map, zoals in stijlen/. */
export function leesMap(map: string, id: string): Pakket {
  const hier = path.join(map, id), stijl = JSON.parse(fs.readFileSync(path.join(hier, "stijl.json"), "utf8")) as Stijl;
  return keur(id, stijl, new Map(fs.readdirSync(hier).filter((f) => f !== "stijl.json").sort().map((f) => [f, fs.readFileSync(path.join(hier, f))])));
}
export const mappen = (map: string) => (fs.existsSync(map) ? fs.readdirSync(map, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);

/** Een pakket als één bestand: zo wordt een stijl los uitgegeven, en zo bewaart de cloud hem. Dezelfde inhoud geeft altijd hetzelfde bestand. */
export const inpakken = ({ stijl, bestanden }: Pakket): Buffer => Buffer.from(JSON.stringify({ stijl, bestanden: Object.fromEntries([...bestanden].map(([naam, data]) => [naam, data.toString("base64")])) }));
export function uitpakken(id: string, data: Buffer): Pakket {
  const { stijl, bestanden } = JSON.parse(data.toString()) as { stijl: Stijl; bestanden: Record<string, string> };
  return keur(id, stijl, new Map(Object.entries(bestanden).map(([naam, b]) => [naam, Buffer.from(b, "base64")])));
}

/** Eén regel uit de winkel: de lijst met uitgegeven stijlen, die scripts/stijlen.mjs maakt en winkel.ts leest. */
export interface Uitgegeven { stijl: Stijl; pad: string; /** De naam en de vingerafdruk (sha256) van het bestand. */ bestand: string; som: string }
/** Waar de ondertekende tekst mee begint, zodat een handtekening onder iets anders nooit een lijst met stijlen kan zijn. */
export const KOP = "eigen-cloud-stijlen 1\n";
export const uitgegeven = (p: Pakket): Uitgegeven & { data: Buffer } => { const data = inpakken(p); return { stijl: p.stijl, pad: p.pad, bestand: `${p.stijl.id}-${p.stijl.versie}.json`, som: crypto.createHash("sha256").update(data).digest("hex"), data }; };
