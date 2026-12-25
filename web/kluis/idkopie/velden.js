/**
 * Waar staan de gegevens die je op een kopie van je identiteitsbewijs meestal afschermt? Uit de gelezen woorden met hun plek
 * (delen van de bladzijde, 0..1). Overgenomen uit René Tools (IdVelden.java, IdStappen.java). Alles is een voorstel dat je nakijkt.
 */
import { isBsn } from "../lezen/mrz.js";
export const NAMEN = { strook: "Strook met <<<", bsn: "BSN", documentnummer: "Documentnummer", pasfoto: "Pasfoto", zelf: "Zelf getekend" };
const MAX = 20, g = (n) => Math.max(0, Math.min(1, n));
/** Een vlak binnen de bladzijde. */
export function vlak(soort, x0, y0, x1, y1) { x0 = g(x0); y0 = g(y0); return { soort, x: x0, y: y0, b: Math.max(x0, g(x1)) - x0, h: Math.max(y0, g(y1)) - y0 }; }
const kaal = (s) => s.replace(/^[^\p{L}\p{N}<]+|[^\p{L}\p{N}<]+$/gu, ""), veelCijfers = (t) => { const s = kaal(t), n = (s.match(/\d/g) ?? []).length; return n >= 7 && n >= s.length - 2; };
/** Een regel van de strook: lang, alleen hoofdletters, cijfers en vultekens. */
export function strookRegel(tekst) {
  const s = tekst.replaceAll(" ", "").replaceAll("«", "<"); if (s.length < 22) return false; const vul = (s.match(/</g) ?? []).length;
  return (s.match(/[A-Z0-9<]/g) ?? []).length >= s.length * 0.9 && (vul >= 3 || (s.length >= 28 && s.includes("NLD") && vul >= 1));
}
/** Nummer van een Nederlands paspoort of ID-kaart (twee letters, zes tekens, een cijfer) of rijbewijs (tien cijfers). */
export const isNummer = (s) => /^\d{10}$/.test(s) || /^[A-Z]{2}[A-Z0-9]{6}\d$/.test(s);
/** Ruim om een woord: een derde van de hoogte erbij, zodat ook de randen van de cijfers weg zijn. */
const om = (soort, x0, y0, x1, y1) => { const m = (y1 - y0) * 0.35; return vlak(soort, x0 - m, y0 - m, x1 + m, y1 + m); };
const raakt = (a, b) => a.x < b.x + b.b && b.x < a.x + a.b && a.y < b.y + b.h && b.y < a.y + a.h;

/** Soort document volgens de gelezen tekst: paspoort, idkaart, rijbewijs of "". */
export function soortVan(regels) {
  const s = regels.map((r) => r.woorden.map((w) => w.tekst).join(" ")).join(" ").toUpperCase();
  if (/RIJBEWIJS|DRIVING LICEN/.test(s)) return "rijbewijs"; if (/IDENTITEITSKAART|IDENTITY CARD|I<NLD/.test(s)) return "idkaart"; return /PASPOORT|PASSPORT|P<NLD/.test(s) ? "paspoort" : "";
}
/**
 * De voorstellen. regels = [{ woorden: [{ tekst, x0, y0, x1, y1 }] }]; verhouding = breedte / hoogte; strook = { vlak, vorm } uit de
 * strooklezer (zekerder dan de tekst) of null.
 */
export function voorstellen(regels, verhouding, strook = null) {
  const uit = [], is = regels.map((r) => strookRegel(r.woorden.map((w) => w.tekst.toUpperCase()).join(""))), mrz = regels.filter((_, i) => is[i]).flatMap((r) => r.woorden); let band = null;
  if (strook) { const [, y0, , y1] = strook.vlak, m = ((y1 - y0) / (strook.vorm === "TD1" ? 3 : 2)) * 0.6; band = vlak("strook", 0, y0 - m, 1, y1 > 0.55 ? 1 : y1 + m); }
  // Ook een slecht gelezen regel erboven of eronder moet weg; de strook staat onderaan, dus daar tot de rand.
  else if (mrz.length) { const y0 = Math.min(...mrz.map((w) => w.y0)), y1 = Math.max(...mrz.map((w) => w.y1)), h = Math.max(...mrz.map((w) => w.y1 - w.y0)); band = vlak("strook", 0, y0 - h * 1.6, 1, y1 > 0.55 ? 1 : y1 + h * 1.6); }
  if (band) uit.push(band);
  const erbij = (v) => { if (uit.length < MAX && !uit.some((o) => o.soort === v.soort && raakt(o, v))) uit.push(v); };
  regels.forEach((r, i) => {
    if (is[i]) return; const w = r.woorden;
    for (let a = 0; a < w.length; a++) {
      const s = kaal(w[a].tekst).toUpperCase(), eind = /(?:^|\D)(\d{9})$/.exec(s)?.[1];
      if (eind && isBsn(eind)) { erbij(om("bsn", w[a].x0, w[a].y0, w[a].x1, w[a].y1)); continue; } // ook "BSN:111222333" als één woord
      if (isNummer(s)) { erbij(om("documentnummer", w[a].x0, w[a].y0, w[a].x1, w[a].y1)); continue; }
      if (!/^\d{1,8}$/.test(s)) continue; let n = s, b = a + 1; // negen cijfers in stukjes ("1234 56 789")
      while (b < w.length && n.length < 9 && /^\d+$/.test(kaal(w[b].tekst)) && w[b].x0 - w[b - 1].x1 <= ((w[a].y1 - w[a].y0) * 2) / verhouding) n += kaal(w[b++].tekst);
      if (b > a + 1 && isBsn(n)) { const d = w.slice(a, b); erbij(om("bsn", w[a].x0, Math.min(...d.map((x) => x.y0)), d.at(-1).x1, Math.max(...d.map((x) => x.y1)))); a = b - 1; }
    }
    // Het nummer achter of onder het opschrift, ook als er een leesfout in zit.
    w.forEach((l, a) => {
      const t = l.tekst.toLowerCase(); if (!/burgerservice|^bsn|persoonsnummer/.test(t) && !(/personal/.test(t) && /^no/i.test(w[a + 1]?.tekst ?? ""))) return;
      const best = w.slice(a + 1).find((x) => veelCijfers(x.tekst)) ?? (is[i + 1] ? null : regels[i + 1]?.woorden.find((x) => veelCijfers(x.tekst) && x.x1 > l.x0 - 0.05 && x.x0 < l.x1 + 0.3)); if (best) erbij(om("bsn", best.x0, best.y0, best.x1, best.y1));
    });
  });
  return uit;
}
/**
 * Waar de pasfoto ongeveer staat: links op de voorkant. Er is geen gezichtsherkenning in de kluis, dus dit is een schatting uit de
 * vaste indeling. Met een strook van een paspoort weten we waar de bladzijde begint; anders gaan we uit van een kaart die de foto vult.
 */
export function pasfoto(soort, verhouding, strook) {
  if (strook?.vorm === "TD1") return null; // de achterkant van een kaart
  let x = 0, y = 0, b = 1, h = 1;
  if (strook) { const [x0, , x1, y1] = strook.vlak, w = Math.min(1, (x1 - x0) / 0.9), m = (x0 + x1) / 2; x = Math.max(0, m - w / 2); b = Math.min(1 - x, w); h = Math.min(1, (b * verhouding) / (125 / 88)); y = Math.max(0, Math.min(1, y1 + h * 0.05) - h); }
  const [l, o, r, n] = soort === "paspoort" || strook ? [0.02, 0.18, 0.34, 0.74] : [0.02, 0.2, 0.36, 0.86]; const v = vlak("pasfoto", x + l * b, y + o * h, x + r * b, y + n * h);
  if (strook) v.h = Math.max(0.02, Math.min(v.y + v.h, strook.vlak[1]) - v.y); return { ...v, geschat: true };
}
