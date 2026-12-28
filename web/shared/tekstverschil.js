import { verschil } from "./verschil.js";

/**
 * Wat er in een tekst veranderde, als losse stukjes { van, tot, erin }: van `van` tot `tot` in de oude tekst staat nu `erin`. De stukjes staan
 * op volgorde en raken elkaar niet. Zo kunnen twee mensen (of twee toestellen) dezelfde tekst wijzigen zonder elkaars werk te overschrijven.
 * Rekent alleen, zonder scherm: de webapp, de service worker en de server gebruiken hetzelfde.
 */
const woorden = (t) => t.match(/\n|[^\S\n]+|[^\s]+/g) ?? [], regels = (t) => t.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Nooit midden in een teken knippen dat uit twee delen bestaat, zoals een smiley. */
const half = (t, i) => i > 0 && i < t.length && t.charCodeAt(i - 1) >>> 10 === 54 && t.charCodeAt(i) >>> 10 === 55;

/** Eén stuk dat anders is: voor typen, waar maar op één plek iets verandert. `cursor` = waar je cursor in de nieuwe tekst staat; dan klopt ook "aa" + "a". */
export function eenStuk(oud, nieuw, cursor = null) {
  if (oud === nieuw) return null;
  let na = 0; const kort = Math.min(oud.length, nieuw.length);
  if (cursor !== null && nieuw.length - cursor <= oud.length && oud.endsWith(nieuw.slice(cursor))) na = nieuw.length - cursor;
  else while (na < kort && oud.charCodeAt(oud.length - 1 - na) === nieuw.charCodeAt(nieuw.length - 1 - na)) na++;
  while (na && (half(oud, oud.length - na) || half(nieuw, nieuw.length - na))) na--;
  let voor = 0; const ruimte = kort - na;
  while (voor < ruimte && oud.charCodeAt(voor) === nieuw.charCodeAt(voor)) voor++;
  while (voor && (half(oud, voor) || half(nieuw, voor))) voor--;
  return { van: voor, tot: oud.length - na, erin: nieuw.slice(voor, nieuw.length - na) };
}

/** Per stuk waar het in de oude en de nieuwe tekst stond, geteld in tekens. */
function plekken(oud, nieuw, knip) {
  const a = knip(oud), b = knip(nieuw), v = verschil(a, b); if (!v) return null;
  const uit = []; let i = 0, j = 0, pa = 0, pb = 0;
  for (const s of v) {
    while (i < s.a[0]) pa += a[i++].length; while (j < s.b[0]) pb += b[j++].length;
    const van = pa, in0 = pb; while (i < s.a[1]) pa += a[i++].length; while (j < s.b[1]) pb += b[j++].length;
    uit.push({ van, tot: pa, erin: nieuw.slice(in0, pb) });
  }
  return uit;
}
/** Alles wat er anders is. Eerst per regel, daarbinnen per woord, daarbinnen alleen de letters. */
export function wijzigingen(oud, nieuw) {
  if (oud === nieuw) return [];
  const uit = [];
  for (const r of plekken(oud, nieuw, regels) ?? [eenStuk(oud, nieuw)]) {
    const was = oud.slice(r.van, r.tot);
    for (const w of was && r.erin ? plekken(was, r.erin, woorden) ?? [eenStuk(was, r.erin)] : [{ van: 0, tot: was.length, erin: r.erin }]) {
      const s = eenStuk(was.slice(w.van, w.tot), w.erin); if (s) uit.push({ van: r.van + w.van + s.van, tot: r.van + w.van + s.tot, erin: s.erin });
    }
  }
  return uit;
}
export function pasToe(tekst, stukken) {
  let uit = "", tot = 0; for (const s of stukken) { uit += tekst.slice(tot, s.van) + s.erin; tot = s.tot; }
  return uit + tekst.slice(tot);
}

const heleRegels = (s) => s.erin.startsWith("\n") || s.erin.endsWith("\n");
/**
 * Twee wijzigingen van dezelfde tekst bij elkaar. Raakten ze verschillende stukken, dan komt alles erin; deden ze hetzelfde, dan één keer. Zetten
 * ze allebei nieuwe regels op dezelfde plek (een boodschap onderaan het lijstje), dan komen ze onder elkaar. Anders null: dan moet iemand kiezen.
 */
export function voegSamen(basis, mijn, hun) {
  if (mijn === hun || hun === basis) return mijn; if (mijn === basis) return hun;
  const a = wijzigingen(basis, mijn), b = wijzigingen(basis, hun), uit = [];
  while (a.length || b.length) {
    const x = a[0], y = b[0];
    if (!y || x && x.tot < y.van) { uit.push(a.shift()); continue; }
    if (!x || y.tot < x.van) { uit.push(b.shift()); continue; }
    if (x.van === y.van && x.tot === y.tot) {
      if (x.erin.startsWith(y.erin)) uit.push(x); else if (y.erin.startsWith(x.erin)) uit.push(y);
      else if (x.van === x.tot && heleRegels(x) && heleRegels(y) && x.erin.startsWith("\n") === y.erin.startsWith("\n")) uit.push({ ...x, erin: y.erin + x.erin });
      else return null;
      a.shift(); b.shift(); continue;
    }
    if (x.tot === y.van && x.van < x.tot && y.van < y.tot) uit.push(a.shift()); // vlak naast elkaar
    else if (y.tot === x.van && x.van < x.tot && y.van < y.tot) uit.push(b.shift());
    else return null;
  }
  return pasToe(basis, uit);
}
