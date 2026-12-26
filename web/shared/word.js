/**
 * Een Word-bestand (.docx) tonen, wijzigen en weer opslaan. Een alinea die je niet aanraakt, gaat precies zo terug als hij was.
 * Wat we niet kennen (een veld, een opmerking, een vergelijking) staat er als vast blokje in: dat kun je weghalen, niet veranderen.
 */
import { Zip } from "./zip.js";

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PAKKET = "http://schemas.openxmlformats.org/package/2006", OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", KOP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const WML = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", WTYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const MAX_BLOKKEN = 20_000, BEELD = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const alle = (el, naam) => (el ? [...el.getElementsByTagNameNS("*", naam)] : []), kind = (el, naam) => [...(el?.children ?? [])].find((c) => c.localName === naam) ?? null;
/** Volgorde waarin Word deze onderdelen verwacht. */
const P_ORDE = ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr"], TC_ORDE = ["cnfStyle", "tcW", "gridSpan", "hMerge", "vMerge", "tcBorders", "shd", "noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark"], R_ORDE = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u"];
const MARKEER = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", red: "#ff0000", blue: "#0000ff", lightGray: "#c0c0c0", darkGray: "#808080", darkYellow: "#808000", darkGreen: "#008000", darkCyan: "#008080", darkBlue: "#000080", darkRed: "#800000", darkMagenta: "#800080", black: "#000000" };

export class Word {
  static async lees(buffer) {
    const w = new Word(), zip = (w.zip = Zip.lees(buffer)), rels = await zip.xml("_rels/.rels");
    const hoofd = alle(rels, "Relationship").find((r) => r.getAttribute("Type")?.endsWith("/officeDocument"))?.getAttribute("Target")?.replace(/^\//, "");
    w.pad = hoofd ?? "word/document.xml"; w.map = w.pad.slice(0, w.pad.lastIndexOf("/") + 1);
    w.doc = await zip.xml(w.pad); w.lijf = kind(w.doc?.documentElement, "body");
    if (!w.lijf) throw new Error("Dit is geen Word-bestand dat we kunnen openen.");
    w.ns = w.doc.documentElement.namespaceURI; w.voor = w.doc.documentElement.prefix ? `${w.doc.documentElement.prefix}:` : "";
    w.relPad = `${w.map}_rels/${w.pad.slice(w.map.length)}.rels`; w.rels = await zip.xml(w.relPad);
    w.doel = new Map(alle(w.rels, "Relationship").filter((r) => r.getAttribute("TargetMode") !== "External").map((r) => [r.getAttribute("Id"), new URL(r.getAttribute("Target"), `http://x/${w.map}`).pathname.slice(1)]));
    const deel = (eind) => [...w.doel.values()].find((p) => p.endsWith(eind));
    w.stijlPad = deel("styles.xml"); w.stijlen = w.stijlPad ? await zip.xml(w.stijlPad) : null; w.numPad = deel("numbering.xml"); w.nummers = w.numPad ? await zip.xml(w.numPad) : null;
    w.leesStijlen(); await w.leesBeelden();
    return w;
  }

  val(el, naam = "val") { return el ? el.getAttributeNS(this.ns, naam) ?? el.getAttribute(naam) : null; }
  maak(naam, attrs = {}, doc = this.doc) { const el = doc.createElementNS(this.ns, this.voor + naam); for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(this.ns, (this.voor || "w:") + k, v); return el; }
  /** Zet een eigenschap op zijn plek; bestaat hij al, dan komt deze ervoor in de plaats. */
  plaats(ouder, el, orde) { kind(ouder, el.localName)?.remove(); const na = orde.slice(orde.indexOf(el.localName) + 1); ouder.insertBefore(el, [...ouder.children].find((c) => na.includes(c.localName) || !orde.includes(c.localName)) ?? null); }
  aan(el) { return !!el && !["0", "false", "off", "none"].includes(this.val(el) ?? "1"); }

  leesStijlen() {
    this.stijl = new Map(); this.kopStijl = {};
    for (const s of alle(this.stijlen, "style")) {
      if (this.val(s, "type") !== "paragraph") continue;
      const id = this.val(s, "styleId"), naam = (this.val(kind(s, "name")) ?? "").toLowerCase(), kop = /^heading (\d)$/.exec(naam)?.[1], num = kind(kind(s, "pPr"), "numPr");
      this.stijl.set(id, { kop: kop ? String(Math.min(3, kop)) : naam === "title" ? "titel" : "", op: this.val(kind(s, "basedOn")), num: num && { id: this.val(kind(num, "numId")), niveau: Number(this.val(kind(num, "ilvl")) ?? 0) } });
      if (kop && kop <= 3) this.kopStijl[kop] = id;
    }
    const soort = new Map(); this.lijstSoort = new Map();
    for (const a of alle(this.nummers, "abstractNum")) soort.set(this.val(a, "abstractNumId"), [...a.children].filter((c) => c.localName === "lvl").map((l) => (this.val(kind(l, "numFmt")) === "bullet" ? "punt" : "nummer")));
    for (const n of alle(this.nummers, "num")) this.lijstSoort.set(this.val(n, "numId"), soort.get(this.val(kind(n, "abstractNumId"))) ?? []);
  }
  async leesBeelden() {
    this.beelden = new Map(); this.nieuwBeeld = new Map();
    for (const b of [...alle(this.doc, "blip"), ...alle(this.doc, "imagedata")]) {
      const id = b.getAttributeNS(OFFICE, "embed") ?? b.getAttributeNS(OFFICE, "id") ?? b.getAttribute("r:embed") ?? b.getAttribute("r:id"), pad = this.doel.get(id), type = BEELD[pad?.split(".").pop().toLowerCase()];
      if (type && !this.beelden.has(id)) try { const d = await this.zip.bytes(pad); if (d) this.beelden.set(id, URL.createObjectURL(new Blob([d], { type }))); } catch { /* te groot of kapot: dan een blokje */ }
    }
  }
  sluit() { for (const u of this.beelden.values()) URL.revokeObjectURL(u); this.beelden.clear(); }

  // ───────── Tonen ─────────
  /** Vult het vel. Alles wat in het bestand hoort, houdt zijn nummer in data-n, data-r en data-a. */
  teken(vel) {
    this.vel = vel; this.blok = []; this.run = []; this.vast = []; this.cel = []; this.rij = []; this.afdruk = new Map(); this.veld = 0;
    vel.replaceChildren(...[...this.lijf.children].filter((c) => c.localName !== "sectPr").map((c) => this.tekenBlok(c)));
    if (this.blok.length > MAX_BLOKKEN) throw new Error("Dit document is te groot om hier te openen. Download het om het te openen.");
    for (const p of vel.querySelectorAll("p[data-n]")) this.afdruk.set(p.dataset.n, this.vinger(p));
    for (const c of vel.querySelectorAll("td[data-c]")) this.afdruk.set("c" + c.dataset.c, this.binnen(c));
  }
  /** Sommige browsers en uitbreidingen laten een lege style achter; dat is geen wijziging. */
  binnen(el) { return el.innerHTML.replaceAll(' style=""', ""); }
  vinger(p) { return [p.dataset.kop ?? "", p.dataset.lijst ?? "", p.dataset.niveau ?? "", this.binnen(p)].join("|"); }
  tekenBlok(el) {
    const n = this.blok.push(el) - 1;
    if (el.localName === "p") return this.tekenAlinea(el, n);
    if (el.localName === "tbl") return this.tekenTabel(el, n);
    return this.tekenVast(el, n);
  }
  tekenVast(el, n) {
    const d = document.createElement("div"); d.dataset.vast = n; d.contentEditable = "false";
    const p = el.localName === "p" ? [el] : alle(el, "p"); d.append(...p.map((x) => { const q = document.createElement("div"); q.textContent = this.leesbaar(x); return q; }));
    // Bladwijzers en dergelijke tussen de alinea's: wel bewaren, niet tonen.
    if (!d.textContent.trim()) d.hidden = !alle(el, "sectPr").length || el.localName !== "p"; if (!d.hidden && !d.textContent.trim()) d.className = "sectie";
    return d;
  }
  leesbaar(el) {
    if (["Fallback", "instrText", "delText", "pPr", "rPr"].includes(el.localName)) return "";
    if (el.localName === "t") return el.textContent; if (el.localName === "tab") return "\t"; if (el.localName === "br") return " ";
    return [...el.children].map((c) => this.leesbaar(c)).join("");
  }
  tekenAlinea(el, n) {
    const begon = this.veld, pPr = kind(el, "pPr"), p = document.createElement("p"); let slot = !!kind(pPr, "sectPr");
    for (const f of alle(el, "fldChar")) { const t = this.val(f, "fldCharType"); this.veld += t === "begin" ? 1 : t === "end" ? -1 : 0; if (this.veld < 0) this.veld = 0; }
    // Een inhoudsopgave loopt over meer alinea's: die kan alleen Word bijwerken.
    if (slot || begon || this.veld) return this.tekenVast(el, n);
    p.dataset.n = n; const { kop, lijst } = this.soort(pPr);
    if (kop) p.dataset.kop = kop; if (lijst) { p.dataset.lijst = lijst.soort; if (lijst.niveau) p.dataset.niveau = Math.min(3, lijst.niveau); }
    const kant = this.val(kind(pPr, "jc")); if (["center", "right", "both"].includes(kant)) p.style.textAlign = kant === "both" ? "justify" : kant;
    let groep = null, diep = 0;
    for (const c of el.children) {
      if (["pPr", "proofErr", "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd"].includes(c.localName)) { if (groep && c.localName !== "pPr") groep.push(c); continue; }
      const f = alle(c, "fldChar").map((x) => this.val(x, "fldCharType"));
      if (f.includes("begin")) { groep ??= []; }
      if (groep) { groep.push(c); for (const t of f) diep += t === "begin" ? 1 : t === "end" ? -1 : 0; if (diep <= 0) { p.append(this.blokje(groep)); groep = null; diep = 0; } continue; }
      if (c.localName === "r") p.append(...this.tekenRun(c)); else p.append(this.blokje([c]));
    }
    if (!p.childNodes.length) p.append(document.createElement("br"));
    else if (p.lastChild.nodeName === "BR" || p.lastChild.lastChild?.nodeName === "BR") p.append(document.createElement("br"));
    return p;
  }
  soort(pPr) {
    let id = this.val(kind(pPr, "pStyle")), kop = "", num = null; const eigen = kind(pPr, "numPr");
    if (eigen) num = { id: this.val(kind(eigen, "numId")), niveau: Number(this.val(kind(eigen, "ilvl")) ?? 0) };
    for (let i = 0; id && i < 10; i++) { const s = this.stijl.get(id); if (!s) break; kop ||= s.kop; num ??= s.num; id = s.op; }
    const s = num && num.id !== "0" ? this.lijstSoort.get(num.id)?.[num.niveau] ?? null : null;
    return { kop, lijst: s && !kop ? { soort: s, niveau: num.niveau, id: num.id } : null };
  }
  tekenRun(r) {
    const uit = [], rPr = kind(r, "rPr"), n = this.run.push(rPr) - 1; let tekst = null;
    const erbij = (x) => { if (!tekst) { tekst = this.tekstSpan(rPr, n); uit.push(tekst.span); } tekst.in.append(x); };
    if (this.aan(kind(rPr, "vanish"))) return [this.blokje([r])];
    for (const c of r.children) {
      if (c.localName === "rPr" || c.localName === "lastRenderedPageBreak") continue;
      if (c.localName === "t") erbij(c.textContent); else if (c.localName === "tab") erbij("\t"); else if (c.localName === "noBreakHyphen") erbij("\u2011"); else if (c.localName === "softHyphen") erbij("\u00ad");
      else if (c.localName === "cr" || (c.localName === "br" && !["page", "column"].includes(this.val(c, "type")))) erbij(document.createElement("br"));
      else { const los = r.cloneNode(false); if (rPr) los.append(rPr.cloneNode(true)); los.append(c.cloneNode(true)); uit.push(this.blokje([los])); tekst = null; }
    }
    return uit;
  }
  tekstSpan(rPr, n) {
    const span = document.createElement("span"); span.dataset.r = n; let binnen = span; const st = span.style;
    const kleur = this.val(kind(rPr, "color")), sz = Number(this.val(kind(rPr, "sz"))), hl = MARKEER[this.val(kind(rPr, "highlight"))], va = this.val(kind(rPr, "vertAlign"));
    if (/^[0-9a-f]{6}$/i.test(kleur ?? "")) st.color = `#${kleur}`; if (sz) st.fontSize = `${sz / 2}pt`; if (hl) st.backgroundColor = hl;
    if (this.aan(kind(rPr, "strike"))) st.textDecoration = "line-through"; if (va === "superscript" || va === "subscript") { st.verticalAlign = va === "subscript" ? "sub" : "super"; st.fontSize = "0.7em"; }
    for (const [k, tag] of [["b", "b"], ["i", "i"], ["u", "u"]]) if (this.aan(kind(rPr, k))) { const e = document.createElement(tag); binnen.append(e); binnen = e; }
    return { span, in: binnen };
  }
  /** Iets wat we laten zoals het is: een afbeelding, een link, een veld, een pagina-einde. */
  blokje(nodes) {
    const s = document.createElement("span"); s.dataset.a = this.vast.push(nodes) - 1; s.contentEditable = "false";
    const beeld = nodes.flatMap((n) => [...alle(n, "blip"), ...alle(n, "imagedata")])[0], id = beeld && (beeld.getAttributeNS(OFFICE, "embed") ?? beeld.getAttributeNS(OFFICE, "id") ?? beeld.getAttribute("r:embed")), maat = nodes.flatMap((n) => alle(n, "extent"))[0];
    if (beeld && this.beelden.has(id)) { const i = document.createElement("img"); i.src = this.beelden.get(id); i.alt = ""; if (maat) { i.width = Math.round(maat.getAttribute("cx") / 9525); i.height = Math.round(maat.getAttribute("cy") / 9525); } s.append(i); return s; }
    if (nodes.some((n) => alle(n, "br").some((b) => this.val(b, "type") === "page"))) { s.className = "pagina"; return s; }
    s.textContent = nodes.map((n) => (n.localName === "del" ? "" : this.leesbaar(n))).join(""); if (nodes[0].localName === "hyperlink") s.className = "link";
    if (!s.textContent) { if (beeld || nodes.some((n) => alle(n, "drawing").length || alle(n, "object").length)) { s.className = "leeg"; s.textContent = "▣"; } else s.hidden = true; }
    return s;
  }
  tekenTabel(el, n) {
    const t = document.createElement("table"), b = document.createElement("tbody"); t.dataset.t = n; t.contentEditable = "false"; t.append(b);
    b.append(...[...el.children].filter((c) => c.localName === "tr").map((r) => this.tekenRij(r)));
    return t;
  }
  tekenRij(r) {
    const tr = document.createElement("tr"); tr.dataset.rij = this.rij.push(r) - 1; tr.append(...[...r.children].filter((x) => x.localName === "tc").map((c) => this.tekenCel(c))); return tr;
  }
  tekenCel(c) {
    const td = document.createElement("td"), pr = kind(c, "tcPr"), over = Number(this.val(kind(pr, "gridSpan")) ?? 1), kleur = this.val(kind(pr, "shd"), "fill"); td.dataset.c = this.cel.push(c) - 1; td.dataset.vak = "";
    if (over > 1) td.colSpan = over; if (/^[0-9a-f]{6}$/i.test(kleur ?? "")) td.style.background = `#${kleur}`;
    td.append(...[...c.children].filter((x) => x.localName !== "tcPr").map((x) => this.tekenBlok(x))); return td;
  }

  // ───────── Opslaan ─────────
  async blob() {
    this.nieuwNum = this.nummers?.cloneNode(true) ?? null; this.numAnders = false; this.puntId = null; this.nieuwStijl = null;
    const doc = this.doc.cloneNode(true), lijf = kind(doc.documentElement, "body"), slot = [...lijf.children].filter((c) => c.localName === "sectPr").at(-1), gebruikt = new Set();
    lijf.replaceChildren(...this.lees(this.vel, doc, gebruikt), ...(slot ? [slot] : []));
    if (!kind(lijf, "p") && !kind(lijf, "tbl")) lijf.prepend(this.maak("p", {}, doc));
    // Het begin of einde van een bladwijzer of opmerking waarvan de andere helft weg is.
    for (const [a, b] of [["bookmarkStart", "bookmarkEnd"], ["commentRangeStart", "commentRangeEnd"]]) { const A = alle(lijf, a), B = alle(lijf, b), ids = (x) => new Set(x.map((e) => this.val(e, "id"))), ia = ids(A), ib = ids(B); for (const e of A) if (!ib.has(this.val(e, "id"))) e.remove(); for (const e of B) if (!ia.has(this.val(e, "id"))) e.remove(); }
    await this.zip.zet(this.pad, doc);
    if (this.nieuwStijl) await this.zip.zet(this.stijlPad, this.nieuwStijl);
    if (this.numAnders) { const pad = this.numPad ?? `${this.map}numbering.xml`; await this.zip.zet(pad, this.nieuwNum); if (!this.numPad) await this.koppel(pad, "numbering", { deel: `${WTYPE}.numbering+xml` }); }
    const inDoc = new Set(alle(lijf, "blip").map((b) => b.getAttributeNS(OFFICE, "embed")));
    for (const [id, b] of this.nieuwBeeld) {
      if (inDoc.has(id)) { await this.zip.zet(b.pad, b.bytes); await this.koppel(b.pad, "image", { id, eind: b.eind, soort: b.type }); }
      else if (this.zip.heeft(b.pad)) { this.zip.weg(b.pad); alle(this.rels, "Relationship").find((r) => r.getAttribute("Id") === id)?.remove(); await this.zip.zet(this.relPad, this.rels); } // weer weggehaald
    }
    return this.zip.blob(DOCX);
  }
  /** Een nieuw onderdeel (de lijstnummering, een plaatje) bekend maken in het pakket. Een tweede keer doet niets. */
  async koppel(pad, naam, { id, deel, eind, soort }) {
    const t = await this.zip.xml("[Content_Types].xml"), er = deel ? alle(t, "Override").some((x) => x.getAttribute("PartName") === `/${pad}`) : alle(t, "Default").some((x) => x.getAttribute("Extension")?.toLowerCase() === eind);
    if (!er) { const o = t.createElementNS(`${PAKKET}/content-types`, deel ? "Override" : "Default"); if (deel) o.setAttribute("PartName", `/${pad}`); else o.setAttribute("Extension", eind); o.setAttribute("ContentType", deel ?? soort); if (deel) t.documentElement.append(o); else t.documentElement.prepend(o); await this.zip.zet("[Content_Types].xml", t); }
    this.rels ??= new DOMParser().parseFromString(`<Relationships xmlns="${PAKKET}/relationships"/>`, "application/xml"); const r = this.rels, doel = pad.slice(this.map.length);
    if (alle(r, "Relationship").some((x) => x.getAttribute("Target") === doel)) return;
    if (!id) { let i = 1; while (alle(r, "Relationship").some((x) => x.getAttribute("Id") === `rId${i}`)) i++; id = `rId${i}`; }
    const e = r.createElementNS(`${PAKKET}/relationships`, "Relationship"); e.setAttribute("Id", id); e.setAttribute("Type", `${OFFICE}/${naam}`); e.setAttribute("Target", doel); r.documentElement.append(e); await this.zip.zet(this.relPad, r);
  }
  lees(vak, doc, gebruikt) {
    const uit = []; let los = [], vorige = null;
    const klaar = () => { if (los.some((n) => n.nodeName !== "BR" && n.textContent)) { const p = document.createElement("p"); p.append(...los.map((n) => n.cloneNode(true))); uit.push(this.alinea(p, doc, gebruikt, null).el); vorige = null; } los = []; };
    const loop = (el) => {
      for (const n of el.childNodes) {
        const d = n.dataset ?? {};
        if (d.vast !== undefined) { klaar(); uit.push(doc.importNode(this.blok[d.vast], true)); vorige = null; }
        else if (d.t !== undefined) { klaar(); uit.push(this.tabel(n, doc, gebruikt)); vorige = null; }
        else if (n.nodeName === "P" || (n.nodeName === "DIV" && !n.querySelector("p,div,table"))) { klaar(); const r = this.alinea(n, doc, gebruikt, vorige); uit.push(r.el); vorige = r.num; }
        else if (["DIV", "UL", "OL", "LI", "BLOCKQUOTE"].includes(n.nodeName)) { klaar(); loop(n); }
        else if (n.nodeType === 1 || n.nodeType === 3) los.push(n);
      }
    };
    loop(vak); klaar(); return uit;
  }
  tabel(t, doc, gebruikt) {
    if (t.dataset.raster) return this.tabelVorm(t, doc, gebruikt);
    const el = this.blok[t.dataset.t], nieuw = doc.importNode(el, true), oud = [...el.children].filter((c) => c.localName === "tr"), rijen = [...nieuw.children].filter((c) => c.localName === "tr");
    for (const td of t.querySelectorAll("td[data-c]")) {
      if (td.closest("table") !== t || this.binnen(td) === this.afdruk.get("c" + td.dataset.c)) continue;
      const bron = this.cel[td.dataset.c], r = oud.indexOf(bron.parentNode), c = [...oud[r].children].indexOf(bron), doel = rijen[r].children[c];
      this.vulCel(td, doel, doc, gebruikt);
    }
    return nieuw;
  }
  vulCel(td, doel, doc, gebruikt) {
    const pr = kind(doel, "tcPr"), in_ = this.lees(td, doc, gebruikt); if (in_.at(-1)?.localName !== "p") in_.push(this.maak("p", {}, doc));
    doel.replaceChildren(...(pr ? [pr] : []), ...in_);
  }
  /** Een tabel met rijen of kolommen erbij of eraf (wordvorm.js): opnieuw opgebouwd uit de rijen en cellen die er nu staan. */
  tabelVorm(t, doc, gebruikt) {
    const el = this.blok[t.dataset.t], nieuw = doc.importNode(el, false), breed = t.dataset.raster.split(",").map(Number), grid = this.maak("tblGrid", {}, doc), rijen = [];
    grid.append(...breed.map((w) => this.maak("gridCol", { w }, doc)));
    for (const tr of t.rows) {
      const bron = this.rij[tr.dataset.rij], rij = doc.importNode(bron, false), kids = [...bron.children], een = kids.findIndex((c) => c.localName === "tc"); let at = 0;
      const cellen = [...tr.cells].map((td) => {
        const c = doc.importNode(this.cel[td.dataset.c], true), span = td.colSpan; let pr = kind(c, "tcPr"); if (!pr) c.prepend((pr = this.maak("tcPr", {}, doc)));
        if (this.binnen(td) !== this.afdruk.get("c" + td.dataset.c)) this.vulCel(td, c, doc, gebruikt);
        this.plaats(pr, this.maak("tcW", { w: breed.slice(at, at + span).reduce((a, b) => a + b, 0), type: "dxa" }, doc), TC_ORDE);
        if (span > 1) this.plaats(pr, this.maak("gridSpan", { val: span }, doc), TC_ORDE); else kind(pr, "gridSpan")?.remove();
        c.van = at; at += span; return c;
      });
      rij.append(...kids.slice(0, een).map((x) => doc.importNode(x, true)), ...cellen, ...kids.slice(een).filter((c) => c.localName !== "tc").map((x) => doc.importNode(x, true)));
      // Cellen die over meer rijen lopen: is de bovenste weg, dan begint het samenvoegen een rij lager.
      const boven = rijen.at(-1); for (const c of cellen) { const v = kind(kind(c, "tcPr"), "vMerge"); if (v && this.val(v) !== "restart" && !boven?.some((b) => b.van === c.van && kind(kind(b, "tcPr"), "vMerge"))) this.plaats(kind(c, "tcPr"), this.maak("vMerge", { val: "restart" }, doc), TC_ORDE); }
      rijen.push(cellen); nieuw.append(rij);
    }
    const eerste = kind(nieuw, "tr"); for (const c of el.children) if (!["tr", "tblGrid"].includes(c.localName)) nieuw.insertBefore(doc.importNode(c, true), eerste);
    const pr = kind(nieuw, "tblPr"); if (pr) pr.after(grid); else nieuw.prepend(grid);
    return nieuw;
  }
  alinea(p, doc, gebruikt, vorige) {
    const n = p.dataset.n, bron = n === undefined ? null : this.blok[n], eerste = bron && !gebruikt.has(n), was = this.soort(kind(bron, "pPr"));
    if (eerste) gebruikt.add(n);
    const lijst = p.dataset.lijst ?? "", kop = p.dataset.kop ?? "", zelfdeLijst = lijst === (was.lijst?.soort ?? "");
    if (eerste && this.vinger(p) === this.afdruk.get(n)) return { el: doc.importNode(bron, true), num: was.lijst && { soort: was.lijst.soort, id: was.lijst.id } };
    const el = bron ? doc.importNode(bron, false) : this.maak("p", {}, doc); if (!eerste) for (const a of [...el.attributes]) if (/paraId|textId/.test(a.name)) el.removeAttributeNode(a);
    let pPr = kind(bron, "pPr"); pPr = pPr ? doc.importNode(pPr, true) : this.maak("pPr", {}, doc); let num = was.lijst && { soort: lijst, id: was.lijst.id };
    if (kop !== was.kop) { kind(pPr, "pStyle")?.remove(); if (kop && kop !== "titel") this.plaats(pPr, this.maak("pStyle", { val: this.kopNaam(kop) }, doc), P_ORDE); }
    if (!zelfdeLijst || (lijst && kop !== was.kop)) {
      kind(pPr, "numPr")?.remove(); num = null;
      if (lijst) num = { soort: lijst, id: vorige?.soort === lijst ? vorige.id : this.nieuweLijst(lijst) };
      // Komt het lijstteken uit de stijl (List Bullet), dan wordt het een gewone alinea.
      else if (!kop && this.soort(pPr).lijst) kind(pPr, "pStyle")?.remove();
      if (num || this.soort(pPr).lijst) { const np = this.maak("numPr", {}, doc); np.append(this.maak("ilvl", { val: num ? p.dataset.niveau ?? 0 : 0 }, doc), this.maak("numId", { val: num?.id ?? 0 }, doc)); this.plaats(pPr, np, P_ORDE); }
    }
    if (!lijst) num = null;
    if (pPr.children.length) el.append(pPr);
    // Bladwijzers en opmerkingen horen bij de alinea: het begin vooraan, het einde achteraan.
    const los = eerste ? [...bron.children] : [], groep = new Set(this.vast.flat());
    for (const b of los) if (["bookmarkStart", "commentRangeStart"].includes(b.localName) && !groep.has(b)) el.append(doc.importNode(b, true));
    this.stukjes(p, doc, el, kind(pPr, "rPr"));
    for (const b of los) if (["bookmarkEnd", "commentRangeEnd"].includes(b.localName) && !groep.has(b)) el.append(doc.importNode(b, true));
    return { el, num };
  }
  /** De tekst van een alinea, met de opmaak die er al was en vet, cursief en onderstreept zoals je het nu ziet. */
  stukjes(p, doc, el, basis) {
    const lijst = [];
    const loop = (n, st) => {
      if (n.nodeType === 3) { if (n.data) lijst.push({ t: n.data, st }); return; }
      if (n.nodeType !== 1) return;
      if (n.dataset.a !== undefined) { lijst.push({ a: this.vast[n.dataset.a] }); return; }
      if (n.nodeName === "BR") { lijst.push({ t: "\n", st, br: true }); return; }
      const s = { ...st }, tag = n.nodeName, w = n.style.fontWeight, d = n.style.textDecorationLine || n.style.textDecoration;
      if (n.dataset.r !== undefined) { s.r = this.run[n.dataset.r]; s.b = s.i = s.u = undefined; }
      if (tag === "B" || tag === "STRONG") s.b = true; if (tag === "I" || tag === "EM") s.i = true; if (tag === "U") s.u = true;
      if (w) s.b = w === "bold" || Number(w) >= 600 ? true : false; if (n.style.fontStyle) s.i = n.style.fontStyle === "italic"; if (/underline/.test(d)) s.u = true;
      for (const c of n.childNodes) loop(c, s);
    };
    for (const c of p.childNodes) loop(c, { r: null });
    if (lijst.at(-1)?.br) lijst.pop(); // de laatste houdt alleen de regel open
    const sleutel = (s) => [s.b, s.i, s.u].join(); let run = null, vorig = null;
    for (const x of lijst) {
      if (x.a) { el.append(...x.a.map((n) => doc.importNode(n, true))); run = null; continue; }
      if (!run || vorig.r !== x.st.r || sleutel(vorig) !== sleutel(x.st)) {
        run = this.maak("r", {}, doc); vorig = x.st; const bron = x.st.r ?? basis, rPr = this.maak("rPr", {}, doc); if (bron) rPr.append(...[...bron.children].filter((c) => !["ins", "del", "rPrChange"].includes(c.localName)).map((c) => doc.importNode(c, true)));
        for (const [k, cs] of [["b", "bCs"], ["i", "iCs"], ["u", null]]) {
          const had = this.aan(kind(rPr, k)), wil = x.st[k]; if (!x.st.r && wil === undefined) continue;
          if (!!wil === had && wil !== false) continue;
          kind(rPr, k)?.remove(); if (cs) kind(rPr, cs)?.remove();
          if (wil) { this.plaats(rPr, this.maak(k, k === "u" ? { val: "single" } : {}, doc), R_ORDE); } else if (wil === false) this.plaats(rPr, this.maak(k, { val: k === "u" ? "none" : "0" }, doc), R_ORDE);
        }
        if (rPr.children.length) run.append(rPr); el.append(run);
      }
      for (const deel of x.t.split(/([\n\t\u2011\u00ad])/)) {
        if (!deel) continue; const teken = { "\n": "br", "\t": "tab", "\u2011": "noBreakHyphen", "\u00ad": "softHyphen" }[deel];
        if (teken) { run.append(this.maak(teken, {}, doc)); continue; }
        // Tekens die niet in een Word-bestand mogen staan, maken het onleesbaar.
        const t = this.maak("t", {}, doc); t.textContent = deel.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""); t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); run.append(t);
      }
    }
  }
  kopNaam(kop) {
    if (this.kopStijl[kop]) return this.kopStijl[kop];
    const id = `Kop${kop}EigenCloud`; if (!this.stijlen) return id;
    this.nieuwStijl ??= this.stijlen.cloneNode(true); const wortel = this.nieuwStijl.documentElement;
    if (!alle(wortel, "style").some((s) => this.val(s, "styleId") === id)) {
      const m = (n, a) => this.maak(n, a, this.nieuwStijl), s = m("style", { type: "paragraph", customStyle: "1", styleId: id }), pPr = m("pPr"), rPr = m("rPr"), std = alle(wortel, "style").find((x) => this.val(x, "type") === "paragraph" && this.val(x, "default") === "1");
      s.removeAttributeNS(this.ns, "customStyle"); pPr.append(m("keepNext"), m("spacing", { before: "240", after: "80" }), m("outlineLvl", { val: String(kop - 1) })); rPr.append(m("b"), m("sz", { val: String({ 1: 36, 2: 30, 3: 26 }[kop]) }));
      s.append(m("name", { val: `heading ${kop}` }), ...(std ? [m("basedOn", { val: this.val(std, "styleId") }), m("next", { val: this.val(std, "styleId") })] : []), m("qFormat"), pPr, rPr); wortel.append(s);
    }
    return id;
  }
  nieuweLijst(soort) {
    if (soort === "punt" && this.puntId) return this.puntId;
    this.nieuwNum ??= new DOMParser().parseFromString(`${KOP}<${this.voor}numbering xmlns${this.voor ? `:${this.voor.slice(0, -1)}` : ""}="${this.ns}"/>`, "application/xml"); this.numAnders = true;
    const wortel = this.nieuwNum.documentElement, m = (n, a) => this.maak(n, a, this.nieuwNum), hoogste = (naam, attr) => Math.max(0, ...alle(wortel, naam).map((x) => Number(this.val(x, attr)) || 0)) + 1;
    const a = hoogste("abstractNum", "abstractNumId"), id = String(hoogste("num", "numId")), ab = m("abstractNum", { abstractNumId: a }); ab.append(m("multiLevelType", { val: "hybridMultilevel" }));
    for (let i = 0; i < 4; i++) { const l = m("lvl", { ilvl: i }), pPr = m("pPr"); pPr.append(m("ind", { left: 720 * (i + 1), hanging: 360 })); l.append(m("start", { val: 1 }), m("numFmt", { val: soort === "punt" ? "bullet" : ["decimal", "lowerLetter", "lowerRoman", "decimal"][i] }), m("lvlText", { val: soort === "punt" ? ["•", "◦", "▪", "•"][i] : `%${i + 1}.` }), m("lvlJc", { val: "left" }), pPr); ab.append(l); }
    wortel.insertBefore(ab, [...wortel.children].find((c) => ["num", "numIdMacAtCleanup"].includes(c.localName)) ?? null);
    const num = m("num", { numId: id }); num.append(m("abstractNumId", { val: a })); wortel.insertBefore(num, kind(wortel, "numIdMacAtCleanup"));
    if (soort === "punt") this.puntId = id; return id;
  }
}

/** Een leeg Word-document, of een met inhoud (de xml van de alinea's, zie sjabloonword.js). */
export async function leegWord(inhoud = "<w:p/>") {
  const N = `xmlns:w="${WML}"`, z = new Zip();
  const kop = (n, sz) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
  const delen = {
    "[Content_Types].xml": `<Types xmlns="${PAKKET}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WTYPE}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WTYPE}.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${PAKKET}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="${PAKKET}/relationships"><Relationship Id="rId1" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    "word/document.xml": `<w:document ${N}><w:body>${inhoud}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": `<w:styles ${N}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${kop(1, 36)}${kop(2, 30)}${kop(3, 26)}</w:styles>`,
  };
  for (const [n, t] of Object.entries(delen)) await z.zet(n, KOP + t);
  return z.blob(DOCX);
}
