// taal: niet vertalen (landen en nationaliteiten worden in het Nederlands bewaard, zoals op Nederlandse formulieren)
/**
 * De strook met <<< op een paspoort, ID-kaart of verblijfsdocument (MRZ, ICAO 9303): ontleden, controlecijfers nakijken en
 * twijfelachtige tekens verbeteren met de tweede keus. Overgenomen uit René Tools (Mrz.java en MrzTekst.java), met dezelfde
 * grenzen en testbeelden. Zonder scherm en zonder netwerk; er gaat nooit iets van de tekst naar een logboek.
 */
export const ALFABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ<";
/** Soort per plek: 9 = cijfer, A = letter, * = alles, c = controlecijfer, s = geslacht. "?" = niet gelezen: wordt nooit gegokt. */
const MIS = "?", LIMIET = 10, LIMIET_CONTROLE = 40, MAX_MARGE = 6, MAX_EXTRA = 8;
const n = (c, x) => c.repeat(x);
const controle = (delen, regel, plek, mag = false) => ({ delen, regel, plek, mag });
export const TD1 = { naam: "TD1", regels: 3, lengte: 30, soorten: ["AAAAA" + n("*", 9) + "c" + n("*", 15), n("9", 6) + "cs" + n("9", 6) + "cAAA" + n("*", 11) + "c", n("A", 30)],
  doc: controle([[0, 5, 14]], 0, 14), geboren: controle([[1, 0, 6]], 1, 6), geldig: controle([[1, 8, 14]], 1, 14), geheel: controle([[0, 5, 30], [1, 0, 7], [1, 8, 15], [1, 18, 29]], 1, 29), extra: [] };
export const TD2 = { naam: "TD2", regels: 2, lengte: 36, soorten: [n("A", 36), n("*", 9) + "cAAA" + n("9", 6) + "cs" + n("9", 6) + "c" + n("*", 7) + "c"],
  doc: controle([[1, 0, 9]], 1, 9), geboren: controle([[1, 13, 19]], 1, 19), geldig: controle([[1, 21, 27]], 1, 27), geheel: controle([[1, 0, 10], [1, 13, 20], [1, 21, 35]], 1, 35), extra: [] };
export const TD3 = { naam: "TD3", regels: 2, lengte: 44, soorten: [n("A", 44), n("*", 9) + "cAAA" + n("9", 6) + "cs" + n("9", 6) + "c" + n("*", 14) + "cc"],
  doc: controle([[1, 0, 9]], 1, 9), geboren: controle([[1, 13, 19]], 1, 19), geldig: controle([[1, 21, 27]], 1, 27), geheel: controle([[1, 0, 10], [1, 13, 20], [1, 21, 43]], 1, 43), extra: [controle([[1, 28, 42]], 1, 42, true)] };
export const VORMEN = [TD1, TD2, TD3];

const cijfer = (c) => c >= "0" && c <= "9", letter = (c) => c >= "A" && c <= "Z";
const waarde = (c) => (cijfer(c) ? +c : letter(c) ? c.charCodeAt(0) - 55 : 0);
export const controlecijfer = (s) => [...s].reduce((som, c, i) => som + waarde(c) * [7, 3, 1][i % 3], 0) % 10;
export const veld = (t, c) => c.delen.map(([r, van, tot]) => t[r].slice(van, tot).join("")).join("");
function klopt(t, c) {
  const d = t[c.regel][c.plek], f = veld(t, c);
  if (d === MIS || f.includes(MIS)) return false;
  if (d === "<") return c.mag && (!f.replaceAll("<", "") || controlecijfer(f) === 0);
  return cijfer(d) && controlecijfer(f) === +d;
}
export const magHier = (soort, c) => (soort === "9" ? cijfer(c) : soort === "c" ? cijfer(c) || c === "<" : soort === "A" ? letter(c) || c === "<" : soort === "s" ? "MFX<".includes(c) : c !== MIS);

/** Eén plek: de mogelijke tekens, beste eerst, met hun kosten. */
export const plek = (tekens, kosten) => ({ tekens, kosten });
export const onbekend = () => plek([MIS], [LIMIET * 2]);
function beperk(p, soort) {
  if (p.tekens.length === 1 && p.tekens[0] === MIS) return p;
  const t = [], k = [];
  p.tekens.forEach((c, i) => { if (magHier(soort, c)) { t.push(c); k.push(p.kosten[i]); } });
  if (!t.length) for (const c of ALFABET) if (magHier(soort, c)) { t.push(c); k.push(LIMIET * 2); }
  return plek(t, k);
}
const marge = (p) => (p.tekens.length < 2 ? Infinity : p.kosten[1] - p.kosten[0]);
const datumOk = (t, i) => {
  const s = t.slice(i, i + 6).join(""); if (!/^\d{6}$/.test(s)) return false;
  const j = +s.slice(0, 2), m = +s.slice(2, 4), d = +s.slice(4), dagen = [31, j % 4 ? 28 : 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && m <= 12 && d >= 1 && d <= dagen[m - 1];
};

/** Een lezing van de hele strook. verbeterd = velden waar een teken met de tweede keus is rechtgezet. */
export class Lezing {
  constructor(vorm, tekst, kosten, verbeterd = new Set()) {
    Object.assign(this, { vorm, tekst, verbeterd, afwijking: kosten / (vorm.regels * vorm.lengte), naamTwijfel: false, kwart: -1, vlak: null });
    this.docOk = klopt(tekst, vorm.doc); this.geborenOk = klopt(tekst, vorm.geboren); this.geldigOk = klopt(tekst, vorm.geldig); this.geheelOk = klopt(tekst, vorm.geheel);
    this.extraOk = vorm.extra.every((c) => klopt(tekst, c));
  }
  get aantal() { return +this.docOk + +this.geborenOk + +this.geldigOk + +this.geheelOk; }
  regel(i) { return this.tekst[i].join(""); }
  /** Lijkt weinig op OCR-B, zoals de gelaserde strook van een Nederlands paspoort: namen zijn dan niet zeker. */
  get afwijkend() { return this.afwijking >= LIMIET; }
  /** De datums bestaan en de eerste letter past bij de vorm. */
  get aannemelijk() {
    const [g, v] = this.vorm === TD1 ? [0, 8] : [13, 21], c = this.tekst[0][0];
    return datumOk(this.tekst[1], g) && datumOk(this.tekst[1], v) && (this.vorm === TD3 ? c === "P" : "IACR".includes(c) || (this.vorm === TD2 && c === "V"));
  }
  /** Documentnummer, geboortedatum en einddatum kloppen met hun controlecijfer. In een afwijkende letter telt dat alleen zonder verbetering. */
  get bruikbaar() {
    if (!this.docOk || !this.geborenOk || !this.geldigOk) return false;
    return this.afwijking < LIMIET || (this.afwijking < LIMIET_CONTROLE && !["doc", "geboren", "geldig"].some((x) => this.verbeterd.has(x)) && this.aannemelijk);
  }
  get zeker() { return this.bruikbaar && !this.afwijkend && !this.naamTwijfel && this.geheelOk && this.extraOk && !this.verbeterd.size; }
  /** Genoeg om de plek en de stand van de strook te vertrouwen, ook als de gegevens niet te lezen zijn. */
  get houvast() { return this.bruikbaar || (this.aantal >= 2 && this.afwijking < LIMIET && !this.verbeterd.size); }
}

/** De beste lezing binnen de regels van deze vorm. */
export function ontcijfer(vorm, regels) {
  if (regels.length !== vorm.regels || regels.some((r) => r.length !== vorm.lengte)) return null;
  const p = regels.map((r, l) => r.map((x, i) => beperk(x, vorm.soorten[l][i]))), t = p.map((r) => r.map((x) => x.tekens[0]));
  let kosten = p.flat().reduce((s, x) => s + x.kosten[0], 0); const verbeterd = new Set(), alle = [["doc", vorm.doc], ["geboren", vorm.geboren], ["geldig", vorm.geldig], ...vorm.extra.map((c) => ["extra", c])];
  for (const [naam, c] of alle) { const extra = verbeter(t, p, c, []); if (extra > 0) { kosten += extra; verbeterd.add(naam); } }
  // De controle over de hele strook mag niets breken wat per veld al klopt.
  const extra = verbeter(t, p, vorm.geheel, alle.map(([, c]) => c).filter((c) => klopt(t, c))); if (extra > 0) { kosten += extra; verbeterd.add("geheel"); }
  return new Lezing(vorm, t, kosten, verbeterd);
}
/** Vervangt hooguit twee tekens met echte twijfel, zodat het controlecijfer klopt en wat al klopte blijft kloppen. */
function verbeter(t, p, c, houd) {
  if (klopt(t, c)) return 0;
  let plekken = [...c.delen.flatMap(([r, van, tot]) => Array.from({ length: tot - van }, (_, i) => [r, van + i])), [c.regel, c.plek]];
  if (plekken.some(([r, i]) => t[r][i] === MIS)) return 0;
  plekken = plekken.filter(([r, i]) => marge(p[r][i]) <= MAX_MARGE).sort((a, b) => marge(p[a[0]][a[1]]) - marge(p[b[0]][b[1]]));
  const goed = () => klopt(t, c) && houd.every((h) => klopt(t, h)); let beste = MAX_EXTRA, wissel = null;
  for (const [r, i] of plekken) {
    const x = p[r][i], oud = t[r][i];
    for (let k = 1; k < x.tekens.length; k++) { const e = x.kosten[k] - x.kosten[0]; if (e >= beste || e > MAX_MARGE) break; t[r][i] = x.tekens[k]; if (goed()) { beste = e; wissel = [[r, i, x.tekens[k]]]; } }
    t[r][i] = oud;
  }
  const m = Math.min(plekken.length, 8);
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
    const [r1, i1] = plekken[i], [r2, i2] = plekken[j], a = p[r1][i1], b = p[r2][i2], o1 = t[r1][i1], o2 = t[r2][i2];
    for (let x = 1; x < Math.min(a.tekens.length, 3); x++) for (let y = 1; y < Math.min(b.tekens.length, 3); y++) {
      const e1 = a.kosten[x] - a.kosten[0], e2 = b.kosten[y] - b.kosten[0]; if (e1 > MAX_MARGE || e2 > MAX_MARGE || e1 + e2 >= beste) continue;
      t[r1][i1] = a.tekens[x]; t[r2][i2] = b.tekens[y]; if (goed()) { beste = e1 + e2; wissel = [[r1, i1, a.tekens[x]], [r2, i2, b.tekens[y]]]; }
    }
    t[r1][i1] = o1; t[r2][i2] = o2;
  }
  if (!wissel) return 0;
  for (const [r, i, x] of wissel) t[r][i] = x;
  return Math.max(beste, 1e-6);
}
/** Uit zekere tekst, voor tests en zelf plakken. */
export function ontleed(...regels) {
  const vorm = VORMEN.find((v) => v.regels === regels.length && regels.every((r) => r.length === v.lengte));
  return vorm ? ontcijfer(vorm, regels.map((r) => [...r].map((c) => plek([c], [0])))) : null;
}
/** Is a een betere lezing dan b? */
export function beter(a, b) {
  if (!b) return true; if (a.bruikbaar !== b.bruikbaar) return a.bruikbaar;
  if (a.bruikbaar && a.afwijkend !== b.afwijkend) return !a.afwijkend;
  return a.bruikbaar && a.aantal !== b.aantal ? a.aantal > b.aantal : a.afwijking < b.afwijking;
}

// ───────── Naar gegevens ─────────

const schoon = (s) => s.replaceAll("<", " ").trim().replace(/ +/g, " ");
const TUSSEN = new Set("van de der den het ter ten te in op la le du da di von zu al el bin".split(" "));
function woorden(s, tussen) {
  const w = schoon(s).toLowerCase().split(" ").filter(Boolean);
  return w.map((x, i) => (tussen && TUSSEN.has(x) && i < w.length - 1 ? x : x[0].toUpperCase() + x.slice(1))).join(" ");
}
export const geldigeDatum = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s ?? ""); if (!m) return false; const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return +m[1] > 0 && d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3]; };
export const isBsn = (s) => /^\d{9}$/.test(s) && s !== "000000000" && [...s].reduce((som, c, i) => som + c * (i === 8 ? -1 : 9 - i), 0) % 11 === 0;
// Namen van landen staan als gegeven in de kluis, dus altijd in het Nederlands.
/** Zo worden ze bewaard, ook als het scherm in het Engels staat. */
export const NEDERLAND = "Nederland";
const LANDEN = { NLD: ["Nederland", "Nederlandse"], BEL: ["België", "Belgische"], D: ["Duitsland", "Duitse"], DEU: ["Duitsland", "Duitse"], FRA: ["Frankrijk", "Franse"], GBR: ["Verenigd Koninkrijk", "Britse"], ESP: ["Spanje", "Spaanse"], ITA: ["Italië", "Italiaanse"], PRT: ["Portugal", "Portugese"], POL: ["Polen", "Poolse"], TUR: ["Turkije", "Turkse"], MAR: ["Marokko", "Marokkaanse"], SUR: ["Suriname", "Surinaamse"], USA: ["Verenigde Staten", "Amerikaanse"], LUX: ["Luxemburg", "Luxemburgse"], AUT: ["Oostenrijk", "Oostenrijkse"], CHE: ["Zwitserland", "Zwitserse"], IRL: ["Ierland", "Ierse"], GRC: ["Griekenland", "Griekse"], SYR: ["Syrië", "Syrische"], UKR: ["Oekraïne", "Oekraïense"], ROU: ["Roemenië", "Roemeense"], BGR: ["Bulgarije", "Bulgaarse"], HUN: ["Hongarije", "Hongaarse"], CZE: ["Tsjechië", "Tsjechische"], DNK: ["Denemarken", "Deense"], SWE: ["Zweden", "Zweedse"], NOR: ["Noorwegen", "Noorse"], FIN: ["Finland", "Finse"], IDN: ["Indonesië", "Indonesische"], IND: ["India", "Indiase"], CHN: ["China", "Chinese"], XXA: ["", "Staatloos"] };
const land = (code, welke) => { const c = schoon(code); return LANDEN[c] ? LANDEN[c][welke] : c; };
/** Landcodes hebben geen controlecijfer. Een onbekende code die één teken scheelt met de andere op het document, wordt die (in twijfel). */
const landcode = (code, andere) => (!LANDEN[schoon(code)] && LANDEN[schoon(andere)] && [...code].filter((c, i) => c !== andere[i]).length === 1 ? andere : code);

/**
 * Wat er op het document staat, als voorstel: { document, persoon, twijfel, zeker }. `vandaag` = jjjj-mm-dd. twijfel = velden die
 * iemand zelf moet nakijken. Een BSN komt alleen mee als de lezing helemaal zeker is en de elfproef klopt.
 */
export function gegevens(l, vandaag) {
  const [een, twee, drie] = l.tekst.map((r) => r.join("")), kaart = l.vorm === TD1, document = {}, persoon = {};
  const code = een.slice(0, 2), [namen, nummer, geboren, geslacht, geldig, nat, extra] = kaart
    ? [drie, een.slice(5, 14), twee.slice(0, 6), twee[7], twee.slice(8, 14), twee.slice(15, 18), een.slice(15, 30)]
    : [een.slice(5), twee.slice(0, 9), twee.slice(13, 19), twee[20], twee.slice(21, 27), twee.slice(10, 13), twee.slice(28, l.vorm === TD3 ? 42 : 35)];
  document.documentsoort = code[0] === "P" ? "paspoort" : code === "IR" || code[0] === "R" ? "verblijfsdocument" : "IAC".includes(code[0]) ? "identiteitskaart" : "anders";
  const datum = (s, eeuw) => { const d = `${eeuw}${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`; return geldigeDatum(d) ? d : ""; };
  if (l.docOk) document.document = schoon(nummer).replaceAll(" ", "");
  if (l.geldigOk) document.geldig = datum(geldig, "20");
  const uitgever = een.slice(2, 5); document.uitgifteland = land(landcode(uitgever, nat), 0);
  if (!namen.includes(MIS)) { const [achter, voor = ""] = namen.split(/<<(.*)/s); persoon.naam = woorden(achter, true); persoon.voornamen = woorden(voor, false); }
  if (l.geborenOk) { const d = datum(geboren, "20"); persoon.geboortedatum = d && d <= vandaag ? d : datum(geboren, "19"); }
  if ("MF<X".includes(geslacht)) persoon.geslacht = { M: "M", F: "V" }[geslacht] ?? "X";
  persoon.nationaliteit = land(landcode(nat, uitgever), 1);
  const bsn = schoon(extra).replaceAll(" ", ""); if (isBsn(bsn) && l.zeker) persoon.bsn = bsn;
  for (const o of [document, persoon]) for (const k of Object.keys(o)) if (!o[k]) delete o[k];
  const twijfel = [["doc", "document"], ["geboren", "geboortedatum"], ["geldig", "geldig"]].filter(([v]) => l.verbeterd.has(v)).map(([, k]) => k);
  if (!LANDEN[schoon(uitgever)]) twijfel.push("uitgifteland"); if (!LANDEN[schoon(nat)]) twijfel.push("nationaliteit");
  if (l.afwijkend || l.naamTwijfel) twijfel.push("naam", "voornamen", "nationaliteit", "uitgifteland", "geslacht");
  return { document, persoon, twijfel: [...new Set(twijfel)], zeker: l.zeker };
}

// ───────── Uit gewone tekstherkenning ─────────
// Voor een strook in een ander lettertype. Die lezer maakt eigen fouten (< als «, K of C; O voor 0; een teken dubbel). Wat na het
// rechtzetten niet met drie controlecijfers en echte datums klopt, telt niet.

const SPELING = 4, MAX_WEG = 2, VERWISSEL = 4, MAX_LEZINGEN = 20000, MAX_PER_BEGIN = 6000, ONZICHTBAAR = "G6L1K<";
const WISSEL = { O: "0Q", 0: "OD", D: "0", Q: "0O", I: "1L", 1: "IL", L: "1I", Z: "2", 2: "Z", S: "5", 5: "S", B: "8", 8: "B", G: "6", 6: "G", A: "4", 4: "A", T: "7", 7: "T", K: "<", C: "<", E: "<", "<": "K" };
/** Stukken op dezelfde hoogte worden één regel. Een stuk = { tekst, x0, y0, x1, y1 }. */
export function alsRegels(stukken) {
  const groepen = [];
  for (const s of [...stukken].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    const bij = groepen.find(([e]) => (Math.min(e.y1, s.y1) - Math.max(e.y0, s.y0)) * 2 > Math.min(e.y1 - e.y0, s.y1 - s.y0));
    if (bij) bij.push(s); else groepen.push([s]);
  }
  return groepen.map((g) => g.sort((a, b) => a.x0 - b.x0).map((s) => s.tekst).join(""));
}
/** wijze 0: een vreemd teken is <; 1: weglaten; 2: / is 7 en | is 1. */
const opschonen = (s, wijze) => [...s.toUpperCase()].map((c) => (/\s/.test(c) ? "" : letter(c) || cijfer(c) ? c : "«≪".includes(c) ? "<<" : "<‹(€".includes(c) ? "<" : wijze === 0 ? "<" : wijze === 2 && c === "/" ? "7" : wijze === 2 && c === "|" ? "1" : "")).join("");
function vul(s) {
  const t = [...s];
  for (let anders = true; anders;) { anders = false; for (let i = 0; i < t.length; i++) if ("KCESX".includes(t[i]) && (t[i - 1] === "<" || t[i + 1] === "<")) { t[i] = "<"; anders = true; } }
  return t.join("");
}
/** Namen zijn woorden met één < ertussen en één keer <<. Vanaf wat daar niet in past is alles <. */
function naamregel(s, van) {
  let i = van, dubbel = false, stop = -1;
  while (i < s.length && stop < 0) {
    let v = 0; while (s[i] === "<") { v++; i++; }
    if (i >= s.length) break;
    const begin = i; while (i < s.length && s[i] !== "<") i++;
    const w = s.slice(begin, i), eerste = begin === van; let los = w.length === 1 && "KCESX".includes(w);
    if (los) { const m = /^(<+)([A-Z]*)(.?)/.exec(s.slice(i)); los = !(m && m[1].length <= 2 && m[2].length >= 2 && (!m[3] || m[3] === "<")); }
    const goed = /^[A-Z]+$/.test(w) && (eerste || v === 1 || (v === 2 && !dubbel)) && !los;
    if (v === 2 && !eerste) dubbel = true;
    if (!goed) stop = begin - v;
  }
  if (stop < 0) return s;
  stop = Math.max(stop, van); return s.slice(0, stop) + "<".repeat(s.length - stop);
}
function kandidaat(s) {
  if (s.length >= 20 && s.length < 30 - SPELING && s.includes("<<")) return true;
  if (s.length < 30 - SPELING || s.length > 44 + SPELING + MAX_WEG) return false;
  return (s.match(/</g)?.length ?? 0) >= 2 || (s.match(/\d/g)?.length ?? 0) >= 10;
}
/** Op lengte brengen: < erbij of eraf in de langste rij <, of aan het eind. */
function passend(s, lengte) {
  const v = lengte - s.length; if (!v) return [s]; if (Math.abs(v) > SPELING) return [];
  let van = -1, tot = -1; for (const m of s.matchAll(/<+/g)) if (m[0].length > tot - van) { van = m.index; tot = van + m[0].length; }
  const uit = new Set();
  if (v > 0) { if (van >= 0) uit.add(s.slice(0, tot) + "<".repeat(v) + s.slice(tot)); uit.add(s + "<".repeat(v)); }
  else { if (van >= 0 && tot - van > -v) uit.add(s.slice(0, van) + s.slice(van - v)); uit.add(s.slice(0, v)); }
  return [...uit];
}
const naamPlek = (v) => (v === TD1 ? [2, 0] : [0, 5]);
function varianten(v, regel, s) {
  const uit = new Map(), erbij = (t, weg) => { if (!uit.has(t)) uit.set(t, weg); }, [naamR, naamVan] = naamPlek(v);
  for (const t of passend(s, v.lengte)) erbij(t, 0);
  if (regel === naamR) {
    const basis = [s];
    if (v === TD3 && s.length > 5 && s[0] === "<") basis.push("P" + s);
    if (v === TD3 && s.length > 5 && "CRFBDK".includes(s[0])) basis.push("P" + s.slice(1));
    for (const b of basis) { const x = naamregel(b, naamVan); for (const t of passend(x, v.lengte)) erbij(t, 0); erbij(x.slice(0, v.lengte).padEnd(v.lengte, "<"), 0); }
    return [...uit];
  }
  const kop = v === TD1 ? 15 : 28;
  // Met één of twee dubbel gelezen tekens weg: alleen naast zijn verwisseling of naast zichzelf (1I, 7T, 00).
  const dubbel = []; for (let i = 0; i < Math.min(s.length, kop + MAX_WEG); i++) { const w = WISSEL[s[i]] ?? ""; if ((i && (w.includes(s[i - 1]) || s[i - 1] === s[i])) || (i + 1 < s.length && w.includes(s[i + 1]))) dubbel.push(i); }
  const weg = [[], ...dubbel.map((a) => [a]), ...dubbel.flatMap((a, i) => dubbel.slice(i + 1).map((b) => [a, b]))];
  for (const w of weg) { const b = [...s].filter((_, i) => !w.includes(i)).join(""); if (b.length < kop) continue; for (const rest of passend(vul(b.slice(kop)), v.lengte - kop)) erbij(b.slice(0, kop) + rest, w.length); }
  return [...uit];
}
const plekkenUit = (v, regels) => regels.map((r, l) => [...r].map((c, i) => {
  const soort = v.soorten[l][i], t = [], k = []; if (magHier(soort, c)) { t.push(c); k.push(0); }
  for (const x of WISSEL[c] ?? "") if (magHier(soort, x) && !t.includes(x)) { t.push(x); k.push(VERWISSEL); }
  return t.length ? plek(t, k) : onbekend();
}));
const KERN = [["doc", "doc"], ["geboren", "geboren"], ["geldig", "geldig"]];
const eens = (a, b) => a.vorm === b.vorm && KERN.every(([k]) => veld(a.tekst, a.vorm[k]) === veld(b.tekst, b.vorm[k]));

/** De beste strook in gelezen tekstregels, of null. */
export function uitTekst(ruw) {
  const rs = ruw.map((s) => [opschonen(s, 0), opschonen(s, 1), opschonen(s, 2)]), uit = []; let totaal = 0;
  for (let i = rs.length - 1; i >= 0; i--) {
    if (!rs[i].some(kandidaat)) continue;
    let hier = 0;
    for (const v of VORMEN) {
      if (i + v.regels > rs.length) continue;
      const keuze = Array.from({ length: v.regels }, (_, l) => [...new Map(rs[i + l].filter(kandidaat).flatMap((s) => varianten(v, l, s)).reverse())].reverse());
      if (keuze.some((x) => !x.length)) continue;
      const [naamR, naamVan] = naamPlek(v), naamRuw = rs[i + naamR][0];
      const stap = (l, gekozen, weg) => {
        if (totaal >= MAX_LEZINGEN || hier >= MAX_PER_BEGIN) return;
        if (l < v.regels) { for (const [t, w] of keuze[l]) stap(l + 1, [...gekozen, t], weg + w); return; }
        totaal++; hier++;
        const r = ontcijfer(v, plekkenUit(v, gekozen)); if (!r?.bruikbaar || !r.aannemelijk || (weg && KERN.some(([k]) => r.verbeterd.has(k)))) return;
        const netjes = r.regel(naamR) === naamregel(r.regel(naamR), naamVan); uit.push({ r, weg, netjes, gaaf: netjes && naamRuw === r.regel(naamR) });
      };
      stap(0, [], 0);
    }
  }
  const orde = (a, b) => a.weg - b.weg || a.r.verbeterd.size - b.r.verbeterd.size || b.netjes - a.netjes || b.gaaf - a.gaaf || b.r.zeker - a.r.zeker || b.r.aantal - a.r.aantal || a.r.afwijking - b.r.afwijking;
  const best = uit.reduce((b, l) => (!b || orde(l, b) < 0 ? l : b), null); if (!best) return null;
  const { r } = best, aantal = r.verbeterd.size;
  // Klopt het ook op een andere manier, dan is dat veld een voorstel. Net als wanneer er iets weggelaten moest worden.
  for (const l of uit) if (l.r !== r && l.r.vorm === r.vorm && l.weg === best.weg && l.r.verbeterd.size === aantal) for (const [k] of KERN) if (veld(l.r.tekst, r.vorm[k]) !== veld(r.tekst, r.vorm[k])) r.verbeterd.add(k);
  if (best.weg) for (const [k] of KERN) r.verbeterd.add(k);
  r.naamTwijfel = !best.gaaf || best.weg > 0;
  return r;
}
export const bevestigd = (ls) => ls.some((a, i) => ls.slice(i + 1).some((b) => eens(a, b)));
/** De lezing om te gebruiken uit meer lezingen van dezelfde foto. Wat verschilt is een voorstel. */
export function kiesLezing(ls) {
  if (!ls.length) return null;
  const minst = (x) => x.reduce((a, b) => (b.verbeterd.size < a.verbeterd.size ? b : a)), paren = ls.filter((a, i) => ls.some((b, j) => i !== j && eens(a, b)));
  if (paren.length) return minst(paren);
  const r = minst(ls); for (const o of ls) for (const [k] of KERN) if (o.vorm !== r.vorm || veld(o.tekst, o.vorm[k]) !== veld(r.tekst, r.vorm[k])) r.verbeterd.add(k);
  if ([...veld(r.tekst, r.vorm.doc)].some((c) => ONZICHTBAAR.includes(c))) r.verbeterd.add("doc");
  return r;
}
