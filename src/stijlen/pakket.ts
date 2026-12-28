// taal: niet vertalen (meldingen voor wie een stijl maakt; ze staan alleen in het logboek)
/**
 * Een stijl is een los pakket: een map met een beschrijving (stijl.json), opmaak, een lettertype en een voorbeeld. Geen code: een stijl zegt alleen
 * welke bouwstenen van de app hij gebruikt (`vormen`) en hoe die eruitzien. Zo kan een stijl nooit bij je gegevens, en hoef je om er een te maken de app
 * niet te kennen. Hier wordt nagekeken of een pakket klopt; dat geldt voor de stijlen die bij de cloud zitten en voor wat er later los bij komt.
 * Uitleg voor wie er een maakt: stijlen/LEESMIJ.md.
 */
import crypto from "node:crypto";

/** Welke vormen de app kan tekenen (web/shared/bouwstenen.js). Een hoger getal = er kwam een bouwsteen bij die een stijl nodig kan hebben. */
export const BOUWSTENEN = 1;
export const VORMEN = { dag: ["rug", "balken", "wijzerplaat"], cijfers: ["staafjes", "getallen", "klokjes"], post: ["staafjes", "balken", "wijzerplaat"] } as const;
const HOEKEN = ["recht", "gewoon", "rond"];

export interface Stijl {
  id: string; naam: string; /** Eigen telling, los van de versie van je cloud. */ versie: number; /** Vanaf welke BOUWSTENEN hij werkt. */ bouwstenen: number;
  /** Eén zin, per taal. */ over: Record<string, string>;
  /** De eigen kleuren, zoals een thema in web/shared/stijl.js. Kiest iemand een thema, dan gelden die kleuren op de vormen van deze stijl. */
  kleur: { h: number; c: number; kleur: string; /** Voor wat eruit springt in een tekening. */ tweede?: string };
  /** Het vlak bovenaan een scherm: "kleur" is de volle kleur, getallen zijn een donkere tint ervan (helderheid en sterkte). Zonder is er geen vlak. */
  held?: "kleur" | { l: number; c: number }; /** De bovenbalk op de telefoon heeft de kleur van dat vlak; de statusbalk van je telefoon wordt dan ook zo. */ boven?: boolean;
  hoeken?: string; /** De naam van het lettertype in stijl.css. */ letter?: string;
  vormen: Partial<Record<keyof typeof VORMEN, string>>;
}
export type Bestanden = Map<string, Buffer>;
export interface Pakket { stijl: Stijl; bestanden: Bestanden; /** Verandert mee met de inhoud, dus een toestel kan alles bewaren onder dit adres. */ pad: string }

export const SOORT: Record<string, string> = { css: "text/css; charset=utf-8", woff2: "font/woff2", svg: "image/svg+xml", webp: "image/webp", txt: "text/plain; charset=utf-8" };
/** De Android-app laat alleen zo'n naam door (ThemaRegel.java). */
const NAAM = /^[a-z]{3,12}$/, BESTAND = /^[a-z0-9-]+\.(css|woff2|svg|webp|txt)$/, MAX = 400_000;

/** Wat er mis is met een pakket, of null. */
export function fout(id: string, s: Stijl, bestanden: Bestanden): string | null {
  const tekst = (w: unknown, max: number) => typeof w === "string" && w.length > 0 && w.length <= max && !/[<>"\\]/.test(w), getal = (w: unknown, van: number, tot: number) => typeof w === "number" && w >= van && w <= tot, hex = (w: unknown) => typeof w === "string" && /^#[0-9a-f]{6}$/.test(w);
  if (!NAAM.test(id) || s?.id !== id) return "de naam van de map en id in stijl.json moeten gelijk zijn, met kleine letters";
  if (!tekst(s.naam, 30) || !tekst(s.over?.nl, 140) || !Object.values(s.over).every((t) => tekst(t, 140))) return "naam of over klopt niet";
  if (!Number.isInteger(s.versie) || s.versie < 1 || !Number.isInteger(s.bouwstenen)) return "versie en bouwstenen zijn hele getallen";
  if (!getal(s.kleur?.h, 0, 360) || !getal(s.kleur.c, 0, 3) || !hex(s.kleur.kleur) || (s.kleur.tweede !== undefined && !hex(s.kleur.tweede))) return "kleur klopt niet";
  if (s.held !== undefined && s.held !== "kleur" && !(getal(s.held?.l, 0, 0.5) && getal(s.held.c, 0, 0.3))) return "held klopt niet";
  if (s.boven !== undefined && !(s.boven === true && s.held)) return "boven kan alleen met een held";
  if (s.hoeken !== undefined && !HOEKEN.includes(s.hoeken)) return "hoeken klopt niet";
  if (s.letter !== undefined && !/^[A-Za-z0-9 ]{1,40}$/.test(s.letter)) return "letter klopt niet";
  for (const [soort, vorm] of Object.entries(s.vormen ?? {})) if (!(VORMEN as Record<string, readonly string[]>)[soort]?.includes(vorm)) return `de vorm ${soort}: ${vorm} bestaat niet`;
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
