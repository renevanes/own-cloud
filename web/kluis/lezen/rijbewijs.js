/**
 * De genummerde velden op de voorkant van een rijbewijs, uit de regels van de tekstherkenning. Overgenomen uit René Tools
 * (Rijbewijs.java). Nooit een BSN, en geen verbeteringen in namen: wat twijfelachtig is, staat in `twijfel`.
 */
import { controlecijfer, geldigeDatum } from "./mrz.js";
const LABEL = () => /(?<![A-Za-z0-9.,])(4\s*[abc]|[12359])(?:\s*[.:),]\s*|\s+)/gi, DATUM = () => /(?<![A-Za-z0-9])([0-3]?\d)[. /-]([01]?\d)[. /-]((?:19|20)\d{2})(?![A-Za-z0-9])/g;
const MIN_REGEL = 20, MIN_VELD = 30, twee = (n) => String(n).padStart(2, "0");
export function datum(s) { const m = DATUM().exec(s); if (!m) return ""; const d = `${m[3]}-${twee(m[2])}-${twee(m[1])}`; return geldigeDatum(d) ? d : ""; }
const naam = (s) => { s = s.replace(/\s+/g, " ").trim(); return s.length <= 120 && /^[\p{L}\p{M} .'’-]+$/u.test(s) && s.replace(/[^\p{L}]/gu, "").length >= 2 ? s : ""; };
const nummer = (s) => { s = s.replace(/\s+/g, "").toUpperCase(); return /^[A-Z0-9]{8,20}$/.test(s) && /\d/.test(s) ? s : ""; };
export function categorieen(s) { const l = s.toUpperCase().trim().split(/[\s,/;|]+/); return l.every((x) => /^(AM|A1|A2|A|B1|BE|B|C1E|C1|CE|C|D1E|D1|DE|D|T|L)$/.test(x)) ? [...new Set(l)].join(", ") : ""; }
/** Loopt een rijbewijs van `van` tot `tot`: 5, 10 of 15 jaar later, dezelfde dag of een dag eerder. */
export const looptijd = (van, tot, jaren = [5, 10, 15]) => jaren.some((j) => {
  const zelfde = `${+van.slice(0, 4) + j}${van.slice(4)}`; if (tot === zelfde) return true;
  const d = new Date(Date.UTC(+zelfde.slice(0, 4), zelfde.slice(5, 7) - 1, +zelfde.slice(8) - 1)); return tot === d.toISOString().slice(0, 10);
});
const jarenTussen = (a, b) => b.slice(0, 4) - a.slice(0, 4) - (b.slice(5) < a.slice(5) ? 1 : 0);
/** De regel onderaan een Nederlands rijbewijs: 30 tekens, D1NLD, een cijfer, het nummer (10), 13 tekens en een controlecijfer. */
export function onderregel(teksten) {
  let best = null; const c = (x) => ({ O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", B: "8" })[x] ?? x;
  for (const [t, tekst] of teksten.entries()) {
    const s = tekst.toUpperCase().replace(/[^A-Z0-9<]/g, "");
    for (let i = s.indexOf("NLD"); i >= 0; i = s.indexOf("NLD", i + 1)) {
      if (i < 2 || s.length < i + 28 || s[i - 2] !== "D") continue;
      const r = [...s.slice(i - 2, i + 28)].map((x, k) => (k === 1 || (k >= 5 && k < 16) || k === 29 ? c(x) : x)).join(""); if (!/^D\dNLD\d{11}/.test(r)) continue;
      if (/\d$/.test(r) && controlecijfer(r.slice(0, 29)) === +r[29]) return { nummer: r.slice(6, 16), klopt: true, regel: t };
      best ??= { nummer: r.slice(6, 16), klopt: false, regel: t };
    }
  }
  return best;
}
function ernaast(label, regels) {
  let best = null, afstand = Infinity;
  for (const r of regels) {
    if (r === label || r.zeker < 50 || LABEL().test(r.tekst)) continue;
    const h = Math.max(label.y1 - label.y0, r.y1 - r.y0), dy = Math.abs(r.y0 + r.y1 - label.y0 - label.y1) / 2; if (dy > h * 0.65 || r.x0 < label.x1 - 4) continue;
    const d = r.x0 - label.x1 + dy * 3; if (d < afstand) { afstand = d; best = r; }
  }
  return best;
}
/** regels = [{ tekst, zeker (0..100), x0, y0, x1, y1 }]. Geeft { document, persoon, twijfel, gelezen } of null als het geen rijbewijs is. */
export function leesRijbewijs(regels, vandaag, stand = {}) {
  Object.assign(stand, { regels: 0, rijbewijs: false }); if (!regels || regels.length > 200) return null;
  const velden = new Map(), labels = new Set(), teksten = [], zekerheid = [];
  for (const r of regels) {
    if (!(r.zeker >= MIN_REGEL) || r.tekst.length > 500) continue;
    const tekst = r.tekst.replaceAll("\u00a0", " ").trim(), inDatum = [...tekst.matchAll(DATUM())], gevonden = [...tekst.matchAll(LABEL())].filter((m) => !inDatum.some((d) => m.index >= d.index && m.index < d.index + d[0].length)); teksten.push(tekst); zekerheid.push(r.zeker);
    gevonden.forEach((m, i) => {
      const id = m[1].replace(/\s/g, "").toLowerCase(); let w = tekst.slice(m.index + m[0].length, gevonden[i + 1]?.index).trim(), zeker = r.zeker;
      if (!w) { const n = ernaast(r, regels); if (n) { w = n.tekst.trim(); zeker = Math.min(zeker, n.zeker); } }
      if (!w) return; labels.add(id); if (zeker < MIN_VELD) return;
      const oud = velden.get(id); if (!oud) velden.set(id, { w, zeker, dubbel: false }); else { if (oud.w !== w) oud.dubbel = true; if (zeker > oud.zeker) Object.assign(oud, { w, zeker }); }
    });
  }
  stand.regels = teksten.length; const alles = teksten.join(" "); if (alles.length > 12000) return null;
  const titel = /RIJBEW[IJ1L]{1,2}[JS]|DRIVINGLICEN[CS]E|FUHRERSCHEIN|PERMISDECONDUIRE/.test(alles.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]/g, "")), onder = onderregel(teksten), is = stand.rijbewijs = !!onder || titel;
  // Datums zonder veldnummer tellen alleen op de voorkant: op de achterkant staan datums per categorie.
  const datums = titel || labels.has("4a") || labels.has("4b") ? [...new Set(teksten.flatMap((t) => [...t.matchAll(DATUM())].map((m) => datum(m[0]))).filter(Boolean))].sort() : [];
  const document = { documentsoort: "rijbewijs" }, persoon = {}, twijfel = new Set(); let n = 0;
  const gok = (o, k, v) => { o[k] = v; twijfel.add(k); n++; };
  const soort = { 1: [persoon, "naam", naam], 2: [persoon, "voornamen", naam], 3: [persoon, "geboortedatum", (s) => { const d = datum(s); return d && d < vandaag ? d : ""; }], "4a": [document, "afgifte", datum], "4b": [document, "geldig", datum], "4c": [document, "afgegevenDoor", naam], 5: [document, "document", nummer], 9: [document, "categorieen", categorieen] };
  for (const [id, f] of velden) { const [o, k, lees] = soort[id], v = lees(f.w); if (!v) continue; o[k] = v; n++; if (f.zeker < 90 || f.dubbel) twijfel.add(k); }
  if (is) {
    if (onder) {
      const oud = document.document; if (!oud) { document.document = onder.nummer; n++; } else if (onder.klopt) document.document = onder.nummer;
      if (onder.klopt && (oud === onder.nummer || (!oud && zekerheid[onder.regel] >= 85))) twijfel.delete("document"); else twijfel.add("document");
    } else if (!document.document && !labels.has("5")) { const los = [...new Set(teksten.join("\n").match(/(?<![0-9A-Za-z])\d{10}(?![0-9A-Za-z])/g) ?? [])]; if (los.length === 1) gok(document, "document", los[0]); }
    if (!document.geldig && !labels.has("4b")) {
      const paar = datums.flatMap((a, i) => datums.slice(i + 1).filter((b) => looptijd(a, b)).map((b) => [a, b])).reduce((x, y) => (!x || y[1] > x[1] ? y : x), null);
      if (paar) { gok(document, "geldig", paar[1]); if (!document.afgifte && !labels.has("4a")) gok(document, "afgifte", paar[0]); }
    }
    if (!persoon.geboortedatum && !labels.has("3")) { const eerst = document.afgifte ?? document.geldig ?? vandaag, d = datums.find((x) => x < vandaag && jarenTussen(x, eerst) >= 16); if (d) gok(persoon, "geboortedatum", d); }
  }
  for (const j of [10, 5]) {
    if (!document.afgifte && document.geldig) { const d = datums.find((x) => x < document.geldig && looptijd(x, document.geldig, [j])); if (d) gok(document, "afgifte", d); }
    if (!document.geldig && document.afgifte) { const d = datums.find((x) => x > document.afgifte && looptijd(document.afgifte, x, [j])); if (d) gok(document, "geldig", d); }
  }
  if (!is && !(["1", "2", "3", "4b", "5"].every((l) => labels.has(l)) && document.document && persoon.geboortedatum)) return null;
  const zekerNr = !!onder?.klopt; if ((n < 2 && !zekerNr) || (!document.document && !persoon.geboortedatum)) return null;
  const geb = persoon.geboortedatum;
  if (geb && document.afgifte && document.afgifte <= geb) { delete document.afgifte; n--; }
  if (document.geldig && ((geb && document.geldig <= geb) || (document.afgifte && document.geldig < document.afgifte))) { delete document.geldig; n--; }
  if (n < 2 && !zekerNr) return null;
  return { document, persoon, twijfel: [...twijfel].filter((k) => k in document || k in persoon), gelezen: n, zeker: false };
}
/** Twee lezingen samen: aanvullen wat ontbreekt; zeker gaat voor twijfel; wat verschilt is twijfel. */
export function samen(a, b) {
  if (!a || !b) return a ?? b; const twijfel = new Set(a.twijfel), uit = { document: { ...a.document }, persoon: { ...a.persoon } };
  for (const g of ["document", "persoon"]) for (const [k, v] of Object.entries(b[g])) {
    if (k === "documentsoort") continue; const x = uit[g], bt = b.twijfel.includes(k);
    if (!(k in x) || (twijfel.has(k) && !bt)) { x[k] = v; if (bt) twijfel.add(k); else twijfel.delete(k); } else if (x[k] !== v) twijfel.add(k);
  }
  return { ...uit, twijfel: [...twijfel], gelezen: Object.keys(uit.document).length - 1 + Object.keys(uit.persoon).length, zeker: false };
}
export const compleet = (r) => !!(r?.document.document && r.document.geldig && r.persoon.geboortedatum && !r.twijfel.includes("document"));
