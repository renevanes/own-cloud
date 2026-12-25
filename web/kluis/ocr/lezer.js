/** Foto's en bladzijden lezen op het eigen toestel: de strook en de velden van een identiteitsbewijs, en gewone tekst met zijn plek. */
import { alsRegels, bevestigd, gegevens, kiesLezing, Lezing, uitTekst, VORMEN } from "../lezen/mrz.js";
import { draai, grijs, verklein, zwartwit } from "../lezen/strookbeeld.js";
import { compleet, leesRijbewijs, samen } from "../lezen/rijbewijs.js";
const VERDEELD = 11, BLOK = 6, PAGINA = 3; // hoe Tesseract het blad indeelt
let werker = null, nr = 0; const wacht = new Map();
function vraag(wat, beeld, meer = {}) {
  if (!werker) {
    werker = new Worker("/kluis/ocr/werker.js");
    werker.onmessage = ({ data }) => { const w = wacht.get(data.id); wacht.delete(data.id); if (data.fout) w?.nee(new Error("Lezen lukte niet op dit apparaat")); else w?.ja(data.uit); };
    werker.onerror = () => { klaar(new Error("Lezen lukte niet op dit apparaat")); };
  }
  return new Promise((ja, nee) => { const id = ++nr; wacht.set(id, { ja, nee }); werker.postMessage({ id, wat, beeld, ...meer }); });
}
/** Stoppen en alles vergeten, ook wat er nog in het geheugen van de lezer staat (de kluis gaat op slot, of het scherm gaat weg). */
export function klaar(fout = new Error("Gestopt")) { werker?.terminate(); werker = null; for (const w of wacht.values()) w.nee(fout); wacht.clear(); }

/** Een foto rechtop op een doek, hooguit `max` pixels lang. */
export async function doekVan(blob, max = 2600) {
  let b; try { b = await createImageBitmap(blob, { imageOrientation: "from-image" }); } catch { throw new Error("Deze foto kan hier niet worden geopend. Kies een jpg of png."); }
  const f = Math.min(1, max / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * f)); c.height = Math.max(1, Math.round(b.height * f));
  const x = c.getContext("2d", { willReadFrequently: true }); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height); b.close(); return c;
}
export const grijsVan = (doek) => grijs(doek.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, doek.width, doek.height));
export const jpeg = (doek, kwaliteit = 0.9) => new Promise((ja, nee) => doek.toBlob((b) => (b ? ja(b) : nee(new Error("De foto kon niet worden gemaakt"))), "image/jpeg", kwaliteit));
export function draaiDoek(doek, kwart) {
  kwart = ((kwart % 4) + 4) % 4; if (!kwart) return doek; const c = document.createElement("canvas"); c.width = kwart % 2 ? doek.height : doek.width; c.height = kwart % 2 ? doek.width : doek.height;
  const x = c.getContext("2d", { willReadFrequently: true }); x.translate(c.width / 2, c.height / 2); x.rotate((kwart * Math.PI) / 2); x.drawImage(doek, -doek.width / 2, -doek.height / 2); return c;
}
/** Zwart-wit tegen de patronen op de achtergrond. */
function strak(g, max) { const k = verklein(g, max), d = zwartwit(k, 85, Math.max(8, Math.trunc(k.w / 24))); return { ...k, p: d.map((x) => (x ? 0 : 255)) }; }

/** Alleen de strook, uit het beeld zelf. */
export async function strook(g) {
  const r = await vraag("strook", g); if (!r) return null; const l = new Lezing(VORMEN.find((v) => v.naam === r.vorm), r.tekst, r.kosten, new Set(r.verbeterd)); l.kwart = r.kwart; l.vlak = r.vlak; return l;
}
/** Gewone tekst: regels met woorden en hun plek, als deel (0..1) van de breedte en hoogte. */
export async function tekst(g, { verdeeld = false } = {}) {
  const k = strak(g, 2400), r = await vraag("tekst", k, { modus: verdeeld ? VERDEELD : PAGINA }), deel = (v) => ({ ...v, x0: v.x0 / k.w, x1: v.x1 / k.w, y0: v.y0 / k.h, y1: v.y1 / k.h });
  return r.map((x) => ({ ...deel(x), woorden: x.woorden.map(deel) }));
}
/**
 * Een foto van een paspoort, ID-kaart of rijbewijs. Geeft { document, persoon, twijfel, zeker, kwart, bron } of null.
 * Eerst de strook uit het beeld (snel, met controlecijfers), dan gewone tekstherkenning in vier draairichtingen.
 */
export async function leesDocument(doek, vandaag, voortgang = () => {}, tijd = 60_000) {
  const g = grijsVan(doek), eind = Date.now() + tijd, op = () => Date.now() > eind; voortgang(10);
  const s = await strook(g); if (s?.bruikbaar && !s.afwijkend) return { ...gegevens(s, vandaag), kwart: s.kwart, bron: "strook" };
  const uit = (l, kwart) => ({ ...gegevens(l, vandaag), kwart, bron: "strook" });
  let best = null, beste = 0, score = -1, is = false; const stroken = [];
  for (let q = 0; q < 4 && !op() && !compleet(best); q++) {
    voortgang(20 + q * 15); const b = draai(g, q), regels = await vraag("tekst", b, { modus: VERDEELD }), l = uitTekst(alsRegels(regels));
    if (l) { // nog eens, alleen de strook en zwart-wit: twee keer hetzelfde nummer is zeker
      stroken.push(l); for (const r of [2400, 3200]) { if (op() || bevestigd(stroken)) break; const nog = uitTekst(alsRegels(await vraag("tekst", strak(b, r), { modus: BLOK, tekens: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<" }))); if (nog) stroken.push(nog); }
      return uit(kiesLezing(stroken), q);
    }
    const stand = {}, r = leesRijbewijs(regels, vandaag, stand), punten = (r ? 100 * r.gelezen : 0) + (stand.rijbewijs ? 50 : 0) + stand.regels; is ||= stand.rijbewijs; if (punten > score) { score = punten; beste = q; } best = samen(best, r);
  }
  if (s?.bruikbaar) return uit(s, s.kwart); // een afwijkend lettertype: namen in twijfel
  if ((best || is) && !(compleet(best) && best.document.afgifte) && !op()) { voortgang(85); best = samen(best, leesRijbewijs(await vraag("tekst", strak(draai(g, beste), 2000), { modus: VERDEELD }), vandaag)); }
  return best && { ...best, kwart: beste, bron: "tekst" };
}
