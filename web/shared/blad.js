/**
 * Een Excel-bestand (.xlsx) lezen, een cel wijzigen en weer opslaan. We passen alleen de cellen aan die je wijzigt en de uitkomst
 * van formules; grafieken, opmaak, macro's en alles wat we niet kennen blijven staan zoals ze waren.
 */
import { Zip } from "./zip.js";
import { controleer, Fout, kolomNaam, kolomNr, naarBestand, naarDatum, naarScherm, Onbekend, reken, schuif, vanDatum } from "./formules.js";

export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const alle = (el, naam) => [...el.getElementsByTagNameNS("*", naam)], een = (el, naam) => el?.getElementsByTagNameNS("*", naam)[0] ?? null;
const kind = (el, naam) => [...(el?.children ?? [])].find((c) => c.localName === naam) ?? null;
const maak = (bij, naam) => { const w = bij.ownerDocument.documentElement; return bij.ownerDocument.createElementNS(w.namespaceURI, w.prefix ? `${w.prefix}:${naam}` : naam); };
/** Tekst van <si> of <is>, zonder uitspraakhulp (rPh). */
const rijkeTekst = (el) => alle(el, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("");
const MAX_CELLEN = 300_000, MAX_RIJ = 1048576, MAX_KOL = 16384;

// ───────── Getallen op het scherm ─────────
const VAST = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 14: "dd-mm-yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm", 19: "h:mm:ss", 20: "h:mm", 21: "h:mm:ss", 22: "dd-mm-yyyy h:mm", 37: "#,##0", 38: "#,##0", 39: "#,##0.00", 40: "#,##0.00", 44: "€ #,##0.00", 42: "€ #,##0", 45: "mm:ss", 46: "[h]:mm:ss", 49: "@" };
export function opmaakSoort(code) {
  const c = (code ?? "").split(";")[0], kaal = c.replace(/"[^"]*"|\\.|\[(?!h|m|s|\$)[^\]]*\]|\[\$[^\]]*\]|_./gi, "");
  if (c === "@") return { soort: "tekst" };
  if (/[ymdhs]/i.test(kaal) && !/general/i.test(kaal)) return { soort: "datum", datum: /[yd]/i.test(kaal) || /m{3}/i.test(kaal), tijd: /h/i.test(kaal), seconden: /s/i.test(kaal), maandnaam: /m{3}/i.test(kaal), jaar: /y/i.test(kaal), dag: /d/i.test(kaal) };
  const munt = /€|\[\$€/.test(c) ? "€" : /\$(?!€)/.test(c.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, "$1")) ? "$" : /£/.test(c) ? "£" : "", na = /[0#?]\.([0#?]+)/.exec(kaal);
  if (!/[0#?]/.test(kaal) || /general/i.test(kaal) || /E[+-]/i.test(kaal) || /\/[?#\d]/.test(kaal)) return { soort: "gewoon" };
  return { soort: "getal", procent: kaal.includes("%"), cijfers: na ? na[1].length : 0, vast: na ? na[1].replace(/[#?]/g, "").length : 0, duizend: /[#0],[#0]/.test(kaal), munt };
}
export function toon(v, o, taal = "nl-NL") {
  if (v === null || v === undefined) return "";
  if (v instanceof Fout) return v.code;
  if (typeof v === "boolean") return taal.startsWith("nl") ? (v ? "WAAR" : "ONWAAR") : v ? "TRUE" : "FALSE";
  if (typeof v !== "number") return String(v);
  if (o.soort === "datum" && v >= 0 && v < 2_958_466) {
    const d = naarDatum(v), dag = o.datum ? d.toLocaleDateString(taal, { timeZone: "UTC", ...(o.dag ? { day: o.maandnaam ? "numeric" : "2-digit" } : {}), month: o.maandnaam ? "short" : "2-digit", ...(o.jaar ? { year: "numeric" } : {}) }) : "";
    return [dag, o.tijd || o.seconden ? d.toLocaleTimeString(taal, { timeZone: "UTC", hour: "2-digit", minute: "2-digit", ...(o.seconden ? { second: "2-digit" } : {}) }) : ""].filter(Boolean).join(" ");
  }
  if (o.soort === "getal") { const t = (o.procent ? v * 100 : v).toLocaleString(taal, { minimumFractionDigits: o.vast, maximumFractionDigits: o.cijfers, useGrouping: o.duizend }); return `${o.munt ? `${o.munt} ` : ""}${t}${o.procent ? "%" : ""}`; }
  return Math.abs(v) >= 1e15 || (v && Math.abs(v) < 1e-7) ? v.toExponential(4) : v.toLocaleString(taal, { maximumFractionDigits: 10, useGrouping: false });
}
/** Wat iemand typt: een getal, datum, bedrag, percentage of gewoon tekst. `stijl` = numFmtId die erbij hoort als de cel nog geen opmaak heeft. */
export function lezen(t, nl = true) {
  const s = t.trim(), heel = nl ? /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/ : /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
  const getal = (x) => (heel.test(x) ? Number(nl ? x.replaceAll(".", "").replace(",", ".") : x.replaceAll(",", "")) : NaN);
  if (!s) return { v: null };
  if (s[0] === "'") return { v: s.slice(1) };
  // 06 12345678 of 0031…: een telefoonnummer of code, geen getal.
  if (/^0\d/.test(s)) return { v: t };
  if (Number.isFinite(getal(s))) return { v: getal(s) };
  if (/%$/.test(s) && Number.isFinite(getal(s.slice(0, -1).trim()))) return { v: Number((getal(s.slice(0, -1).trim()) / 100).toPrecision(15)), stijl: /[.,]/.test(s) ? 10 : 9 };
  if (/^€/.test(s) && Number.isFinite(getal(s.slice(1).trim()))) return { v: getal(s.slice(1).trim()), stijl: 44 };
  const d = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (d) { const [dag, maand] = nl || Number(d[1]) > 12 ? [d[1], d[2]] : [d[2], d[1]], ms = Date.UTC(d[3], maand - 1, dag); if (Number(d[3]) >= 1900 && new Date(ms).getUTCMonth() === maand - 1) return { v: vanDatum(ms), stijl: 14 }; }
  if (/^(waar|true)$/i.test(s)) return { v: true }; if (/^(onwaar|false)$/i.test(s)) return { v: false };
  return { v: t };
}

class Blad {
  constructor(boek, naam, pad, doc) { Object.assign(this, { boek, naam, pad, gewijzigd: false }); this.laad(doc); }
  /** Alles wat we van het blad onthouden, opnieuw uit het bestand gelezen. */
  laad(doc) {
    const { boek } = this; boek.aantal -= this.cellen?.size ?? 0; Object.assign(this, { doc, rijen: new Map(), cellen: new Map(), kols: 0, laatste: -1 });
    this.data = een(doc, "sheetData"); this.vast = !!een(doc, "sheetProtection") || !this.data;
    let r = -1; const gedeeld = new Map();
    for (const rij of this.data ? this.data.children : []) {
      r = rij.hasAttribute("r") ? Number(rij.getAttribute("r")) - 1 : r + 1; rij.setAttribute("r", r + 1); this.rijen.set(r, rij); let k = -1;
      for (const c of rij.children) {
        if (c.localName !== "c") continue;
        const m = /^([A-Z]+)/.exec(c.getAttribute("r") ?? ""); k = m ? kolomNr(m[1]) : k + 1; c.setAttribute("r", kolomNaam(k) + (r + 1));
        const f = kind(c, "f"), cel = { el: c, r, k, v: boek.waarde(c), f: null, vast: false };
        if (f) {
          const soort = f.getAttribute("t"), si = f.getAttribute("si");
          if (soort === "array" || soort === "dataTable") cel.vast = true;
          else if (soort === "shared" && f.textContent) { gedeeld.set(si, { r, k, f: f.textContent }); cel.f = f.textContent; }
          else if (soort === "shared") { const g = gedeeld.get(si); try { cel.f = g ? schuif(g.f, r - g.r, k - g.k) : null; } catch { cel.f = null; } cel.vast = cel.f === null; }
          else cel.f = f.textContent;
        }
        this.cellen.set(r * MAX_KOL + k, cel);
        if (cel.v !== null || f) { this.kols = Math.max(this.kols, k + 1); this.laatste = Math.max(this.laatste, r); }
        if (++boek.aantal > MAX_CELLEN) throw new Error("Dit rekenblad is te groot om hier te openen. Download het om het te openen.");
      }
    }
    this.samen = alle(doc, "mergeCell").map((m) => { const p = m.getAttribute("ref").split(":").map((x) => /^([A-Z]+)(\d+)$/.exec(x)); return p.length === 2 && p.every(Boolean) ? { r0: p[0][2] - 1, k0: kolomNr(p[0][1]), r1: p[1][2] - 1, k1: kolomNr(p[1][1]) } : null; }).filter(Boolean);
    this.breedtes = alle(doc, "col").map((c) => ({ van: Number(c.getAttribute("min")) - 1, tot: Number(c.getAttribute("max")) - 1, b: Number(c.getAttribute("width")) || 0, weg: c.getAttribute("hidden") === "1" }));
  }
  cel(r, k) { return this.cellen.get(r * MAX_KOL + k); }
  stijl(r, k) { const c = this.cel(r, k); return this.boek.stijl(Number(c?.el.getAttribute("s") ?? 0)); }
  toon(r, k) { const c = this.cel(r, k); return c ? toon(c.v, this.stijl(r, k), this.boek.taal) : ""; }
  /** Wat er in het invoerveld komt te staan. */
  invoer(r, k) {
    const c = this.cel(r, k); if (!c) return "";
    if (c.f !== null) return `=${naarScherm(c.f, this.boek.nl)}`;
    if (typeof c.v === "string") return lezen(c.v, this.boek.nl).v === c.v && c.v[0] !== "=" ? c.v : `'${c.v}`;
    const o = this.stijl(r, k);
    if (typeof c.v === "number") { if (o.soort === "datum" && o.datum && Number.isInteger(c.v)) return toon(c.v, { soort: "datum", datum: true, dag: true, jaar: true }, this.boek.taal); const n = o.procent ? Number((c.v * 100).toPrecision(15)) : c.v, t = String(n); return (this.boek.nl ? t.replace(".", ",") : t) + (o.procent ? "%" : ""); }
    return toon(c.v, o, this.boek.taal);
  }
  /** De cel in het bestand, zo nodig nieuw, op de goede plek in de rij. */
  neem(r, k) {
    const er = this.cel(r, k); if (er) return er;
    const voeg = (ouder, el, nr) => { const na = [...ouder.children].find((x) => nr(x)); ouder.insertBefore(el, na ?? null); };
    let rij = this.rijen.get(r);
    if (!rij) { rij = maak(this.data, "row"); rij.setAttribute("r", r + 1); voeg(this.data, rij, (x) => Number(x.getAttribute("r")) > r + 1); this.rijen.set(r, rij); }
    const el = maak(this.data, "c"); el.setAttribute("r", kolomNaam(k) + (r + 1));
    const kol = alle(this.doc, "col").find((c) => k + 1 >= Number(c.getAttribute("min")) && k + 1 <= Number(c.getAttribute("max"))), s = rij.getAttribute("customFormat") === "1" ? rij.getAttribute("s") : kol?.getAttribute("style");
    if (s) el.setAttribute("s", s);
    voeg(rij, el, (x) => x.localName !== "c" || kolomNr(/^[A-Z]+/.exec(x.getAttribute("r"))[0]) > k);
    rij.removeAttribute("spans");
    const cel = { el, r, k, v: null, f: null, vast: false }; this.cellen.set(r * MAX_KOL + k, cel); return cel;
  }
  /** Zet wat iemand typte. Geeft een fout met uitleg als dat hier niet kan. */
  zet(r, k, tekst) {
    if (this.vast || this.boek.alleenLezen) throw new Error("Dit blad is beveiligd.");
    if (r >= MAX_RIJ || k >= MAX_KOL) throw new Error("Zo groot kan een rekenblad niet zijn.");
    if (this.cel(r, k)?.vast) throw new Error("Deze formule hoort bij een groep cellen. Wijzig hem in Excel of LibreOffice.");
    if (!tekst.trim() && !this.cel(r, k)) return;
    let f = null, v = null, stijl;
    if (/^=./.test(tekst.trim())) { try { f = naarBestand(tekst.trim().slice(1), this.boek.nl); controleer(f); } catch { throw new Error("Deze formule klopt niet, of kennen we hier niet."); } }
    else if (this.stijl(r, k).soort === "tekst") v = tekst || null; else ({ v, stijl } = lezen(tekst, this.boek.nl));
    const cel = this.neem(r, k), oud = kind(cel.el, "f");
    if (oud?.getAttribute("t") === "shared" && oud.textContent) this.losmaken(oud.getAttribute("si"));
    cel.f = f; cel.v = f === null ? v : 0;
    const o = this.stijl(r, k);
    if (stijl && o.soort !== "tekst" && (o.soort === "gewoon" || (stijl === 14) !== (o.soort === "datum"))) cel.el.setAttribute("s", this.boek.metOpmaak(Number(cel.el.getAttribute("s") ?? 0), stijl));
    this.kols = Math.max(this.kols, k + 1); this.laatste = Math.max(this.laatste, r);
    this.schrijf(cel); this.gewijzigd = true;
  }
  /** Hoe een cel er nu voor staat, om hem later precies zo terug te zetten. */
  stand(r, k) { const c = this.cel(r, k); return c ? { f: c.f, v: c.v, s: c.el.getAttribute("s") } : { f: null, v: null, s: null }; }
  herstel(r, k, was) {
    if (!this.cel(r, k)) return; const c = this.neem(r, k); c.f = was.f; c.v = was.v; if (was.s === null) c.el.removeAttribute("s"); else c.el.setAttribute("s", was.s);
    this.schrijf(c); this.gewijzigd = true;
  }
  /** De eerste cel van een gedeelde formule verdwijnt: de rest krijgt zijn eigen formule. */
  losmaken(si) { for (const c of this.cellen.values()) { const f = kind(c.el, "f"); if (f?.getAttribute("si") === si) { for (const a of ["t", "si", "ref"]) f.removeAttribute(a); f.textContent = c.f; } } }
  schrijf(cel) {
    const { el, v } = cel; let f = kind(el, "f");
    for (const c of [...el.children]) if (["v", "is"].includes(c.localName) || (c.localName === "f" && cel.f === null)) c.remove();
    el.removeAttribute("t");
    if (cel.f !== null) { if (!f) { f = maak(el, "f"); el.prepend(f); } if (!f.getAttribute("t")) f.textContent = cel.f; }
    if (v === null) return;
    const na = f && cel.f !== null ? f.nextSibling : el.firstChild;
    if (typeof v === "string" && cel.f === null) { el.setAttribute("t", "inlineStr"); const is = maak(el, "is"), t = maak(el, "t"); t.textContent = v; if (v !== v.trim() || v.includes("\n")) t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); is.append(t); el.insertBefore(is, na); return; }
    const w = maak(el, "v"); w.textContent = v instanceof Fout ? v.code : typeof v === "boolean" ? (v ? "1" : "0") : String(v);
    if (typeof v !== "number") el.setAttribute("t", v instanceof Fout ? "e" : typeof v === "boolean" ? "b" : "str");
    el.insertBefore(w, na);
  }
}

export class Boek {
  aantal = 0; onbekend = 0;
  static async lees(buffer, { taal = "nl-NL" } = {}) {
    const b = new Boek(), zip = (b.zip = Zip.lees(buffer)); b.taal = taal; b.nl = taal.startsWith("nl");
    b.werk = await zip.xml("xl/workbook.xml"); const rels = await zip.xml("xl/_rels/workbook.xml.rels");
    if (!b.werk || !rels) throw new Error("Dit is geen Excel-bestand dat we kunnen openen.");
    const doel = new Map(alle(rels, "Relationship").map((r) => [r.getAttribute("Id"), new URL(r.getAttribute("Target"), "http://x/xl/").pathname.slice(1)]));
    const met = (eind) => [...doel.values()].find((p) => p.endsWith(eind));
    const teksten = met("sharedStrings.xml") && await zip.xml(met("sharedStrings.xml")); b.teksten = teksten ? [...teksten.documentElement.children].filter((x) => x.localName === "si").map(rijkeTekst) : [];
    b.stijlPad = met("styles.xml"); b.stijlen = b.stijlPad ? await zip.xml(b.stijlPad) : null; b.leesStijlen();
    b.alleenLezen = een(b.werk, "workbookPr")?.getAttribute("date1904") === "1"; // een oude telling voor datums: liever niets wijzigen
    b.bladen = [];
    for (const s of alle(b.werk, "sheet")) {
      const pad = doel.get(s.getAttributeNS(REL, "id") ?? s.getAttributeNS("http://purl.oclc.org/ooxml/officeDocument/relationships", "id"));
      if (s.getAttribute("state")?.toLowerCase().includes("hidden") && !pad) continue;
      const doc = pad?.includes("worksheets/") ? await zip.xml(pad) : null;
      if (doc) b.bladen.push(Object.assign(new Blad(b, s.getAttribute("name"), pad, doc), { verborgen: !!s.getAttribute("state")?.toLowerCase().includes("hidden") }));
    }
    if (!b.bladen.length) throw new Error("In dit bestand staat geen rekenblad.");
    return b;
  }
  waarde(c) {
    const t = c.getAttribute("t"), v = kind(c, "v")?.textContent;
    if (t === "inlineStr") return rijkeTekst(c);
    if (v === undefined || v === null || (v === "" && t !== "str")) return null;
    return t === "s" ? this.teksten[Number(v)] ?? "" : t === "b" ? v === "1" : t === "e" ? new Fout(v) : t === "str" || t === "d" ? v : Number(v);
  }
  leesStijlen() {
    const eigen = new Map(this.stijlen ? alle(this.stijlen, "numFmt").map((n) => [n.getAttribute("numFmtId"), n.getAttribute("formatCode")]) : []);
    const letters = this.stijlen ? [...(een(this.stijlen, "fonts")?.children ?? [])].map((f) => ({ vet: !!kind(f, "b") && kind(f, "b").getAttribute("val") !== "0", schuin: !!kind(f, "i") && kind(f, "i").getAttribute("val") !== "0" })) : [];
    this.xf = [...(een(this.stijlen ?? this.werk, "cellXfs")?.children ?? [])].map((x) => ({ ...opmaakSoort(eigen.get(x.getAttribute("numFmtId")) ?? VAST[x.getAttribute("numFmtId")]), ...letters[Number(x.getAttribute("fontId") ?? 0)], kant: kind(x, "alignment")?.getAttribute("horizontal") ?? "", afbreken: kind(x, "alignment")?.getAttribute("wrapText") === "1" }));
  }
  stijl(n) { return this.xf[n] ?? { soort: "gewoon" }; }
  /** Dezelfde opmaak, maar als datum, percentage of bedrag. */
  metOpmaak(n, numFmtId) {
    const lijst = this.stijlen && een(this.stijlen, "cellXfs"), basis = lijst?.children[n]; if (!basis) return n;
    const x = basis.cloneNode(true); x.setAttribute("numFmtId", numFmtId); x.setAttribute("applyNumberFormat", "1");
    const er = [...lijst.children].findIndex((y) => y.isEqualNode(x)); if (er >= 0) return er;
    lijst.append(x); lijst.setAttribute("count", lijst.children.length); this.leesStijlen(); this.stijlNieuw = true; return lijst.children.length - 1;
  }
  /** Alle formules opnieuw. Wat we niet kunnen uitrekenen houdt zijn oude uitkomst. */
  herreken(nu = Date.now()) {
    const op = new Map(this.bladen.map((b) => [b.naam.toLowerCase(), b])), klaar = new Set(), bezig = new Set(); this.onbekend = 0;
    const doe = (blad, cel) => {
      if (cel.f === null || cel.vast || klaar.has(cel)) return;
      if (bezig.has(cel)) throw new Onbekend("kring");
      if (bezig.size > 2000) throw new Onbekend("te diep");
      bezig.add(cel);
      try {
        const v = reken(cel.f, (naam, r, k) => { const b = naam === undefined ? blad : op.get(naam.toLowerCase()); if (!b) return new Fout("#REF!"); const c = b.cel(r, k); if (!c) return null; doe(b, c); return c.v; }, nu);
        const anders = v instanceof Fout ? !(cel.v instanceof Fout) || cel.v.code !== v.code : v !== cel.v;
        if (anders) { cel.v = v; blad.schrijf(cel); blad.gewijzigd = true; }
      } catch (e) { if (!(e instanceof Onbekend)) throw e; this.onbekend++; } finally { bezig.delete(cel); klaar.add(cel); }
    };
    for (const b of this.bladen) for (const c of b.cellen.values()) doe(b, c);
  }
  async blob() {
    for (const b of this.bladen) if (b.gewijzigd) { const d = een(b.doc, "dimension"); if (d) d.setAttribute("ref", b.laatste < 0 ? "A1" : `A1:${kolomNaam(Math.max(0, b.kols - 1))}${b.laatste + 1}`); await this.zip.zet(b.pad, b.doc); }
    if (this.stijlNieuw) await this.zip.zet(this.stijlPad, this.stijlen);
    // Excel rekent bij openen alles nog eens na; de oude rekenvolgorde klopt misschien niet meer.
    const w = this.werk.documentElement; let calc = een(w, "calcPr");
    if (!calc) { calc = maak(w, "calcPr"); const na = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"]; w.insertBefore(calc, [...w.children].find((x) => na.includes(x.localName)) ?? null); }
    calc.setAttribute("fullCalcOnLoad", "1"); await this.zip.zet("xl/workbook.xml", this.werk);
    if (this.zip.heeft("xl/calcChain.xml")) {
      this.zip.weg("xl/calcChain.xml");
      for (const [pad, naam, attr] of [["[Content_Types].xml", "Override", "PartName"], ["xl/_rels/workbook.xml.rels", "Relationship", "Target"]]) { const d = await this.zip.xml(pad); for (const x of alle(d, naam)) if (x.getAttribute(attr)?.endsWith("calcChain.xml")) x.remove(); await this.zip.zet(pad, d); }
    }
    return this.zip.blob(XLSX);
  }
}

/** Een leeg rekenblad, of een met inhoud: de xml van de kolommen en rijen, en meer opmaak (zie sjabloonblad.js). */
export async function leegBlad(naam = "Blad1", { cols = "", rijen = "", stijlen } = {}) {
  const M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', T = "application/vnd.openxmlformats-officedocument.spreadsheetml", P = "http://schemas.openxmlformats.org/package/2006", z = new Zip(), kop = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const delen = {
    "[Content_Types].xml": `<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${T}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${M} xmlns:r="${REL}"><sheets><sheet name="${naam}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${M}><dimension ref="A1"/>${cols}<sheetData>${rijen}</sheetData></worksheet>`,
    "xl/styles.xml": stijlen ?? `<styleSheet ${M}><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  for (const [n, t] of Object.entries(delen)) await z.zet(n, kop + t);
  return z.blob(XLSX);
}
