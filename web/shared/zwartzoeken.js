import { platOpPlek } from "./plat.js";

/**
 * Zoekt in de tekst van een pdf wat je liever zwart maakt: namen die je opgeeft, en nummers en adressen die aan hun vorm te herkennen zijn. Alles gebeurt op
 * het toestel. Rekent alleen; het scherm is web/uitbreidingen/pdf/zoekzwart.js.
 *
 * Liever iets te veel dan te weinig: wat gevonden is zie je eerst op een lijst, en wat je niet ziet kun je niet weghalen.
 */
export const SOORTEN = ["bsn", "iban", "mail", "telefoon", "adres", "geboren", "aanhef", "datum"];

/** BSN: negen cijfers waarvan de elfproef klopt. */
export const isBsn = (c) => /^\d{9}$/.test(c) && c !== "000000000" && [...c].reduce((som, x, i) => som + x * (i === 8 ? -1 : 9 - i), 0) % 11 === 0;
/** IBAN: de rest na delen door 97 is 1. */
export function isIban(s) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false; let rest = 0;
  for (const t of s.slice(4) + s.slice(0, 4)) for (const c of String(parseInt(t, 36))) rest = (rest * 10 + Number(c)) % 97;
  return rest === 1;
}

const MAAND = "(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|january|february|march|may|june|july|august|october|jan|feb|mrt|mar|apr|jun|jul|aug|sept?|okt|oct|nov|dec)";
const DATUM = `(?:\\d{1,2} ?[-/.] ?\\d{1,2} ?[-/.] ?(?:19|20)?\\d{2}|(?:19|20)\\d{2}-\\d{2}-\\d{2}|\\d{1,2} ${MAAND}\\.? (?:19|20)\\d{2}|${MAAND} \\d{1,2},? (?:19|20)\\d{2})(?!\\d)`;
const TUSSEN = "(?:van|de|der|den|ten|ter|het|'t|el|al|von|di|da|la|le)", WOORD = "\\p{Lu}[\\p{L}'’-]+";
const NAAM = `(?:(?:\\p{Lu}\\.[ ]?){1,5}|${WOORD} )?(?:${TUSSEN} ){0,3}${WOORD}(?: (?:${TUSSEN} ){0,3}${WOORD}){0,2}`;
/** Hele stukken die met een groep beginnen: de groep `v` staat ervoor en blijft staan. */
const VORM = {
  mail: /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.\p{L}{2,}/giu,
  telefoon: /(?<![\p{L}\d+])(?:(?:\+|00)[1-9]\d{0,2}[ .-]{0,2}(?:\(0\)[ .-]?)?\d(?:[ .-]?\d){6,10}|\(?0\d{1,3}\)?[ .-]{0,3}\d(?:[ .-]?\d){5,8})(?!\d)/gu,
  adres: /(?:(?<!\p{L})\p{Lu}[\p{L}.'’-]+(?: [\p{L}.'’-]+){0,3} \d{1,5}(?:[ -]?[a-zA-Z](?!\p{L})|-\d{1,4})?[ ,]{1,3})?(?<!\d)[1-9]\d{3} ?(?!SA|SD|SS)[A-Z]{2}(?![\p{L}\d])(?: {1,2}(?:'s-)?\p{Lu}[\p{L}'’-]+)?/gu,
  geboren: new RegExp(`(?<v>(?:geboren|geboortedatum|geb\\.|geboorte|date of birth|born)[^\\d\\n]{0,25}?)${DATUM}`, "giu"),
  datum: new RegExp(`(?<!\\d)${DATUM}`, "giu"),
};
const AANHEF = new RegExp(`(?<v>(?<!\\p{L})(?:[Dd]e heer|[Mm]evrouw|[Dd]hr\\.?|[Mm]evr\\.?|[Mm]w\\.?|[Tt]\\.a\\.v\\.|[Mm]rs?\\.|[Mm]s\\.|(?:[Vv]olledige |[Aa]chter)?[Nn]aam ?:|[Nn]ame ?:) ?(?:(?:en|and) (?:[Mm]evrouw|[Mm]evr\\.?) )?)(?<n>${NAAM})`, "gu");

function* cijfers(tekst) {
  for (const m of tekst.matchAll(/(?<![\d.,])\d(?:[ .-]?\d){8}(?!\d)/g)) if (isBsn(m[0].replace(/\D/g, ""))) yield [m.index, m.index + m[0].length];
}
/** Hoe lang een rekeningnummer in een land is. */
const LANG = { NL: 18, BE: 16, DE: 22, FR: 27, LU: 20, GB: 22, IE: 22, ES: 24, PT: 25, IT: 27, AT: 20, CH: 21, DK: 18, SE: 24, NO: 15, FI: 18, PL: 28, CZ: 24, HU: 28, RO: 24, BG: 22, HR: 21, GR: 27, TR: 26, LT: 20 };
function* rekeningen(tekst) {
  for (const m of tekst.matchAll(/(?<![\p{L}\d])[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]){11,30}/gu)) {
    // Achter het nummer kan nog een woord staan: tot de lengte van dat land, en anders van lang naar kort tot het klopt.
    const lang = LANG[m[0].slice(0, 2).toUpperCase()];
    for (let l = m[0].length; l >= 15; l--) if ((!lang || m[0].slice(0, l).replace(/ /g, "").length === lang) && isIban(m[0].slice(0, l).replace(/ /g, "").toUpperCase()) && m[0][l - 1] !== " ") { yield [m.index, m.index + l]; break; }
  }
}
const HELE_DATUM = new RegExp(`^${DATUM}$`, "iu");
function* nummers(tekst) {
  for (const m of tekst.matchAll(VORM.telefoon)) { const n = m[0].replace(/\D/g, "").length; if (n >= 9 && !HELE_DATUM.test(m[0])) yield [m.index, m.index + m[0].length]; }
}
/** Namen achter "de heer", "mevrouw" of "Naam:". Staan ze eenmaal vast, dan zoek je ze in het hele stuk. */
export const namenIn = (tekst) => [...new Set([...tekst.matchAll(AANHEF)].map((m) => m.groups.n.trim()))];

const vrij = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Een woord of naam: hoofdletters en accenten maken niet uit, en tussen twee woorden mag een regel eindigen. */
function* woord(plat, w) {
  const kaal = platOpPlek(w.normalize("NFC").trim()).replace(/[’]/g, "'"); if (kaal.length < 2) return;
  const begin = /^[\p{L}\p{N}]/u.test(kaal) ? "(?<![\\p{L}\\p{N}])" : "", eind = /[\p{L}\p{N}]$/u.test(kaal) ? "(?:'?s)?(?![\\p{L}\\p{N}])" : "";
  for (const m of plat.matchAll(new RegExp(begin + kaal.split(/\s+/).map(vrij).join("\\s+") + eind, "gu"))) yield [m.index, m.index + m[0].length];
}

/**
 * Wat er in deze tekst zwart kan: [{ van, tot, soort, tekst }], op volgorde en zonder dubbele. `soorten` zijn namen uit SOORTEN, `woorden` wat iemand zelf
 * opgaf, `namen` wat `namenIn` in het hele stuk vond. Overlappen er twee, dan telt de eerste soort, en is het vlak zo groot als allebei samen.
 */
export function vind(tekst, { soorten = [], woorden = [], namen = [] }) {
  const uit = [], plat = platOpPlek(tekst).replace(/[’]/g, "'"), erbij = (soort, lijst) => { for (const [van, tot] of lijst) uit.push({ van, tot, soort }); };
  for (const w of woorden) erbij("woord", woord(plat, w));
  for (const s of SOORTEN) if (soorten.includes(s)) {
    if (s === "bsn") erbij(s, cijfers(tekst)); else if (s === "iban") erbij(s, rekeningen(tekst)); else if (s === "telefoon") erbij(s, nummers(tekst));
    else if (s === "aanhef") for (const n of namen) erbij(s, woord(plat, n));
    else erbij(s, [...tekst.matchAll(VORM[s])].map((m) => [m.index + (m.groups?.v?.length ?? 0), m.index + m[0].length]));
  }
  uit.sort((a, b) => a.van - b.van || b.tot - a.tot); const los = [];
  for (const h of uit) { const v = los.at(-1); if (v && h.van < v.tot) v.tot = Math.max(v.tot, h.tot); else los.push({ ...h }); }
  for (const h of los) h.tekst = tekst.slice(h.van, h.tot).replace(/\s+/g, " ").trim();
  return los;
}

/**
 * De tekst van een bladzijde (uit getTextContent van PDF.js) als één geheel, met per teken in welk stukje het staat. Een nieuwe regel wordt een spatie, zodat
 * een naam die over twee regels loopt ook gevonden wordt.
 */
export function bladTekst(items) {
  let tekst = ""; const waar = [];
  items.forEach((t, i) => {
    if (typeof t.str !== "string") return;
    for (let k = 0; k < t.str.length; k++) waar.push([i, k]); tekst += t.str;
    if (t.hasEOL) { waar.push(null); tekst += " "; }
  });
  return { tekst: tekst.replace(/[\u00a0\u2000-\u200a\u202f]/g, " ").replace(/[\u2010-\u2012]/g, "-"), waar };
}

/**
 * De vlakken voor één vondst, in delen van de bladzijde zoals je hem ziet: één per stukje tekst. `kijk` is de viewport van PDF.js; `meet(tekst, letter)` geeft de
 * breedte van tekst in een letter die erop lijkt. We weten niet precies hoe breed elk teken in de pdf is, dus elk vlak is aan alle kanten iets groter.
 */
export function vlakken({ van, tot }, { items, waar }, kijk, meet) {
  const per = new Map(); for (let i = van; i < tot; i++) if (waar[i]) { const [n, k] = waar[i], p = per.get(n); if (p) p[1] = k + 1; else per.set(n, [k, k + 1]); }
  const uit = [];
  for (const [n, [k0, k1]] of per) {
    const t = items[n]; if (!t.str.slice(k0, k1).trim() || !t.width) continue;
    const [a, b, c, d, e, f] = t.transform, lang = Math.hypot(a, b) || 1, hoog = Math.hypot(c, d) || t.height || lang, heel = meet(t.str, t.fontName) || 1, [ux, uy] = [a / lang, b / lang], [nx, ny] = [c / (Math.hypot(c, d) || 1), d / (Math.hypot(c, d) || 1)];
    const eerst = k0 === 0, laatst = k1 >= t.str.trimEnd().length, rand = hoog * .12, x0 = (eerst ? 0 : meet(t.str.slice(0, k0), t.fontName) / heel * t.width) - rand, x1 = (laatst ? t.width : meet(t.str.slice(0, k1), t.fontName) / heel * t.width) + rand;
    const p = [[x0, -.3], [x1, -.3], [x0, 1], [x1, 1]].map(([x, y]) => kijk.convertToViewportPoint(e + ux * x + nx * y * hoog, f + uy * x + ny * y * hoog)), xs = p.map((q) => q[0] / kijk.width), ys = p.map((q) => q[1] / kijk.height);
    const x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys)), r = Math.min(1, Math.max(...xs)), o = Math.min(1, Math.max(...ys)); if (r > x && o > y) uit.push({ x, y, b: r - x, h: o - y, k: 0 });
  }
  return uit;
}

/** De naam van het nieuwe bestand, zonder wat je in de pdf zwart maakte: anders staat het daar alsnog. */
export function naamZonder(naam, woorden) {
  let uit = naam; for (const w of [...woorden].sort((a, b) => b.length - a.length)) for (const [van, tot] of [...woord(platOpPlek(uit).replace(/[_’]/g, (c) => (c === "_" ? " " : "'")), w)].reverse()) uit = uit.slice(0, van) + uit.slice(tot);
  return uit.replace(/([ _-])[ _-]+/g, "$1").replace(/^[ _.-]+|[ _.-]+$/g, "").trim();
}
