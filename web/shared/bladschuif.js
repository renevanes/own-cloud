/**
 * Rijen en kolommen weghalen of ertussen zetten in een Excel-bestand (blad.js). Alles wat naar een plek op het blad wijst schuift mee:
 * formules op elk blad, samengevoegde cellen, opmaakregels, keuzelijsten, filters, tabellen, opmerkingen, plaatjes, grafieken en namen.
 * Staat er iets op het blad waarvan we dat niet zeker weten (een draaitabel, een formulierknop), dan doen we niets en zeggen we dat.
 */
import { kolomNaam, kolomNr, schuif, verwijzingen } from "./formules.js";

const alle = (el, naam) => (el ? [...el.getElementsByTagNameNS("*", naam)] : []), kind = (el, naam) => [...(el?.children ?? [])].find((c) => c.localName === naam) ?? null;
const MAX = { r: 1048576, k: 16384 }, ELDERS = "Doe dit in Excel of LibreOffice.";
/** Onderdelen bij een blad die we mee kunnen schuiven of die nergens naar wijzen. */
const KENT = ["hyperlink", "drawing", "vmlDrawing", "comments", "threadedComment", "table", "printerSettings", "image", "customProperty"];
const weiger = (waarom) => { throw new Error(`${waarom} ${ELDERS}`); };

/** `as` is "r" (rijen) of "k" (kolommen), `op` de eerste, `n` hoeveel: onder nul weghalen, boven nul ertussen zetten. */
export class Schuif {
  constructor(blad, as, op, n) { Object.assign(this, { blad, as, op, n, tot: op - n, naam: blad.naam.toLowerCase() }); }
  weg(i) { return this.n < 0 && i >= this.op && i < this.tot; }
  /** Waar rij of kolom `i` terechtkomt, of null als hij weg is. */
  een(i) { return this.weg(i) ? null : i < this.op ? i : i + this.n; }
  /** Een stuk van a tot en met b; wat ervan overblijft, of null. */
  stuk(a, b) {
    const max = MAX[this.as] - 1;
    if (this.n > 0) { const x = this.een(a), y = this.een(b); return x > max ? null : [x, Math.min(y, max)]; }
    if (this.weg(a) && this.weg(b)) return null;
    // Tot onderaan het blad blijft tot onderaan het blad.
    return [this.weg(a) ? this.op : this.een(a), b === max ? max : this.weg(b) ? this.op - 1 : this.een(b)];
  }
  paar(van, tot) {
    const { as } = this; if (van[as] === null) return [van, tot];
    if (!tot) { const i = this.een(van[as]); return i === null || i >= MAX[as] ? null : [{ ...van, [as]: i }, null]; }
    if (tot[as] === null) return [van, tot];
    const om = van[as] > tot[as], s = this.stuk(om ? tot[as] : van[as], om ? van[as] : tot[as]); if (!s) return null;
    return [{ ...van, [as]: s[om ? 1 : 0] }, { ...tot, [as]: s[om ? 0 : 1] }];
  }
  /** Een formule die op het blad `eigen` staat. */
  formule(f, eigen) {
    return verwijzingen(f, (naam, van, tot) => {
      const b = (naam ?? eigen ?? "").toLowerCase();
      if (b.includes(":") && !b.includes("[")) weiger("Een formule telt over meer bladen tegelijk.");
      return b === this.naam ? this.paar(van, tot) : [van, tot];
    });
  }
  /** Een plek zonder bladnaam ("A1:B3"), of null. */
  plek(ref) { const f = this.formule(ref, this.naam); return f.includes("#REF!") ? null : f; }
  plekken(sqref) { return sqref.trim().split(/\s+/).map((x) => this.plek(x)).filter(Boolean).join(" ") || null; }
}

/** De cel linksboven in een lijst plekken. */
function hoek(sqref) { let r = Infinity, k = Infinity; for (const x of sqref.trim().split(/\s+/)) verwijzingen(x, (_, a, b) => { r = Math.min(r, a.r ?? 0, b?.r ?? Infinity); k = Math.min(k, a.k ?? 0, b?.k ?? Infinity); return [a, b]; }); return { r, k }; }

/** Een opmaakregel of keuzelijst geldt vanaf de cel linksboven; gaat die weg, dan rekent hij vanaf de eerste die blijft. */
function regelFormule(s, f, sqref) {
  const h = hoek(sqref), d = s.weg(h[s.as]) ? s.tot - h[s.as] : 0;
  return s.formule(d ? schuif(f, s.as === "r" ? d : 0, s.as === "k" ? d : 0) : f, s.naam);
}

function telLijst(ouder, naam) { if (!ouder) return; const n = [...ouder.children].filter((c) => c.localName === naam).length; if (!n) ouder.remove(); else if (ouder.hasAttribute("count")) ouder.setAttribute("count", n); }

/** De cellen zelf: weg, opgeschoven, of nieuw met de opmaak van hun buur. */
function cellen(s, blad) {
  const { as, op, n } = s, nieuw = (naam) => { const w = blad.doc.documentElement; return blad.doc.createElementNS(w.namespaceURI, w.prefix ? `${w.prefix}:${naam}` : naam); };
  const leeg = (c, r, k) => { const x = nieuw("c"); x.setAttribute("r", kolomNaam(k) + (r + 1)); x.setAttribute("s", c.getAttribute("s")); return x; };
  if (as === "r") {
    const boven = n > 0 && op > 0 ? blad.rijen.get(op - 1) : null, na = [...blad.rijen].filter(([r]) => r >= op).sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
    if (boven) for (let i = 0; i < n; i++) {
      const rij = nieuw("row"); rij.setAttribute("r", op + i + 1); for (const a of ["s", "customFormat", "ht", "customHeight"]) if (boven.hasAttribute(a)) rij.setAttribute(a, boven.getAttribute(a));
      for (const c of boven.children) if (c.localName === "c" && c.hasAttribute("s")) rij.append(leeg(c, op + i, kolomNr(/^[A-Z]+/.exec(c.getAttribute("r"))[0])));
      blad.data.insertBefore(rij, na);
    }
    for (const [r, rij] of blad.rijen) {
      if (r < op) continue; const naar = s.een(r); if (naar === null) { rij.remove(); continue; }
      if (naar >= MAX.r) weiger("Onderaan dit blad is geen plaats meer.");
      rij.setAttribute("r", naar + 1); for (const c of rij.children) if (c.localName === "c") c.setAttribute("r", c.getAttribute("r").replace(/\d+$/, naar + 1));
    }
    return;
  }
  for (const [r, rij] of blad.rijen) {
    rij.removeAttribute("spans"); let links = null, plek = null;
    for (const c of [...rij.children]) {
      if (c.localName !== "c") continue; const k = kolomNr(/^[A-Z]+/.exec(c.getAttribute("r"))[0]);
      if (k < op) { if (k === op - 1) links = c; continue; }
      const naar = s.een(k); if (naar === null) { c.remove(); continue; }
      if (naar >= MAX.k) weiger("Rechts op dit blad is geen plaats meer.");
      plek ??= c; c.setAttribute("r", kolomNaam(naar) + (r + 1));
    }
    if (n > 0 && links?.hasAttribute("s")) for (let i = 0; i < n; i++) rij.insertBefore(leeg(links, r, op + i), plek ?? [...rij.children].find((c) => c.localName !== "c") ?? null);
  }
  for (const c of alle(blad.doc, "col")) {
    const a = Number(c.getAttribute("min")) - 1, b = Number(c.getAttribute("max")) - 1;
    // Een nieuwe kolom wordt even breed als die ernaast.
    const x = n > 0 && b === op - 1 && c.getAttribute("hidden") !== "1" ? [a, b + n] : s.stuk(a, b); if (!x) { c.remove(); continue; }
    c.setAttribute("min", x[0] + 1); c.setAttribute("max", x[1] + 1);
  }
  const cols = alle(blad.doc, "cols")[0]; if (cols && !cols.children.length) cols.remove();
}

/** Filters tellen hun kolommen vanaf de linkerkant van het filter. */
function filter(s, af) {
  const was = hoek(af.getAttribute("ref")).k, naar = s.plek(af.getAttribute("ref")); if (!naar) { af.remove(); return; }
  if (s.as === "k") { const nu = hoek(naar).k; for (const f of [...af.children].filter((c) => c.localName === "filterColumn")) { const k = s.een(was + Number(f.getAttribute("colId"))); if (k === null) f.remove(); else f.setAttribute("colId", k - nu); } }
  for (const x of alle(af, "sortState").concat(alle(af, "sortCondition"))) { const p = s.plek(x.getAttribute("ref")); if (p) x.setAttribute("ref", p); else x.remove(); }
  af.setAttribute("ref", naar);
}

/** Alles op het blad buiten de cellen. */
function omheen(s, blad) {
  const { doc } = blad, zet = (el, attr) => { if (!el.hasAttribute(attr)) return true; const p = s.plekken(el.getAttribute(attr)); if (p) el.setAttribute(attr, p); return !!p; };
  for (const m of alle(doc, "mergeCell")) { const p = s.plek(m.getAttribute("ref")); if (!p || /^(\w+):\1$/.test(p)) m.remove(); else m.setAttribute("ref", p); }
  telLijst(alle(doc, "mergeCells")[0], "mergeCell");
  for (const el of alle(doc, "autoFilter")) filter(s, el);
  for (const [naam, attr, lijst] of [["hyperlink", "ref", "hyperlinks"], ["ignoredError", "sqref", "ignoredErrors"], ["protectedRange", "sqref", "protectedRanges"], ["cellWatch", "r", "cellWatches"]]) { for (const el of alle(doc, naam)) if (!zet(el, attr)) el.remove(); telLijst(alle(doc, lijst)[0], naam); }
  // Opmaakregels en keuzelijsten: de plek staat in een kenmerk, of (nieuwere soort) in een eigen element.
  for (const el of [...alle(doc, "conditionalFormatting"), ...alle(doc, "dataValidation"), ...alle(doc, "sparkline")]) {
    const los = kind(el, "sqref"), was = los ? los.textContent : el.getAttribute("sqref"); if (!was) continue;
    for (const f of ["formula", "formula1", "formula2", "f"].flatMap((x) => alle(el, x))) if (!f.children.length) f.textContent = el.localName === "sparkline" ? s.formule(f.textContent, s.naam) : regelFormule(s, f.textContent, was);
    for (const v of alle(el, "cfvo")) if (v.getAttribute("type") === "formula" && v.hasAttribute("val")) v.setAttribute("val", regelFormule(s, v.getAttribute("val"), was));
    const naar = s.plekken(was), ouder = el.parentNode; if (!naar) { el.remove(); if (["dataValidations", "conditionalFormattings", "sparklines"].includes(ouder.localName)) telLijst(ouder, el.localName); } else if (los) los.textContent = naar; else el.setAttribute("sqref", naar);
  }
  for (const g of alle(doc, "sparklineGroup")) { const f = kind(g, "f"); if (f) f.textContent = s.formule(f.textContent, s.naam); if (!alle(g, "sparkline").length) g.remove(); }
  for (const b of alle(doc, s.as === "r" ? "rowBreaks" : "colBreaks")) { for (const x of [...b.children]) { const i = s.een(Number(x.getAttribute("id"))); if (i === null) x.remove(); else x.setAttribute("id", i); } if (b.children.length) for (const a of ["count", "manualBreakCount"]) b.setAttribute(a, b.children.length); else b.remove(); }
  // Vastgezette rijen of kolommen bovenaan, en waar de cursor stond.
  for (const p of alle(doc, "pane")) {
    const a = s.as === "r" ? "ySplit" : "xSplit", v = Number(p.getAttribute(a)), view = p.parentNode; if (!/frozen/.test(p.getAttribute("state") ?? "") || !v) continue;
    const begin = hoek(view.getAttribute("topLeftCell") ?? "A1")[s.as]; let over = v;
    if (s.n > 0) { if (s.op >= begin && s.op < begin + v) over += s.n; } else for (let i = begin; i < begin + v; i++) if (s.weg(i)) over--;
    // Is alles weg wat vaststond, dan staat er niets meer vast.
    if (!over) { p.remove(); const x = [...view.children].filter((c) => c.localName === "selection"); x.slice(1).forEach((c) => c.remove()); x[0]?.removeAttribute("pane"); continue; }
    p.setAttribute(a, over);
    if (p.hasAttribute("topLeftCell")) { const h = hoek(p.getAttribute("topLeftCell")); h[s.as] = begin + over; p.setAttribute("topLeftCell", kolomNaam(h.k) + (h.r + 1)); }
  }
  for (const x of alle(doc, "selection")) { const h = hoek(x.getAttribute("activeCell") ?? "A1"); h[s.as] = s.een(h[s.as]) ?? s.op; const c = kolomNaam(h.k) + (h.r + 1); x.setAttribute("activeCell", c); x.setAttribute("sqref", c); x.removeAttribute("activeCellId"); }
}

/** Een tabel in Excel heeft een kop, namen per kolom en soms een totaalregel. */
function tabel(s, doc, metNamen) {
  const t = doc.documentElement, ref = t.getAttribute("ref"), naar = s.plek(ref); let a, b; verwijzingen(ref, (_, x, y) => { a = x; b = y ?? x; return [x, y]; });
  const raakt = s.n < 0 ? s.op <= b[s.as] && s.tot > a[s.as] : s.op > a[s.as] && s.op <= b[s.as];
  if (raakt && s.as === "r" && s.n < 0) {
    const kop = Number(t.getAttribute("headerRowCount") ?? 1), voet = Number(t.getAttribute("totalsRowCount") ?? 0); let over = 0; for (let r = a.r + kop; r <= b.r - voet; r++) if (!s.weg(r)) over++;
    if ((kop && s.weg(a.r)) || (voet && s.weg(b.r)) || !over) weiger("Deze rij hoort bij de kop, het totaal of de laatste regel van een tabel.");
  }
  if (raakt && s.as === "k") {
    const cols = kind(t, "tableColumns"); if (s.n > 0 || !naar || metNamen || !cols) weiger("Deze kolom hoort bij een tabel die we hier niet kunnen aanpassen.");
    [...cols.children].forEach((c, i) => { if (s.weg(a.k + i)) c.remove(); }); cols.setAttribute("count", cols.children.length);
  }
  for (const f of ["calculatedColumnFormula", "totalsRowFormula"].flatMap((x) => alle(t, x))) f.textContent = s.formule(f.textContent, s.naam);
  for (const af of alle(t, "autoFilter")) filter(s, af);
  for (const x of [...t.children].filter((c) => c.localName === "sortState")) x.remove();
  t.setAttribute("ref", naar);
}

/** Plaatjes en grafieken zitten met hun hoeken aan cellen vast. */
function tekening(s, doc) {
  const as = s.as === "r" ? "row" : "col", deel = (el) => ({ i: kind(el, as), off: kind(el, `${as}Off`) });
  for (const a of doc.documentElement.children) {
    const van = kind(a, "from"), tot = kind(a, "to"); if (!van) continue; const v = deel(van), t = tot && deel(tot), i = Number(v.i.textContent), j = t && Number(t.i.textContent), x = s.een(i) ?? s.op;
    if (s.weg(i)) v.off.textContent = "0"; v.i.textContent = x; if (!t) continue;
    if (a.getAttribute("editAs") === "oneCell" || (s.weg(i) && s.weg(j))) t.i.textContent = x + j - i; // houdt zijn maat
    else { if (s.weg(j)) t.off.textContent = "0"; t.i.textContent = s.een(j) ?? s.op; }
  }
}
function opmerkingen(s, doc) { for (const el of [...alle(doc, "comment"), ...alle(doc, "threadedComment")]) { const p = s.plek(el.getAttribute("ref")); if (p) el.setAttribute("ref", p); else el.remove(); } }
/** De gele briefjes zelf staan in een oude soort tekening. */
function briefjes(s, doc) {
  for (const d of alle(doc, "ClientData")) {
    if (d.getAttribute("ObjectType") !== "Note") weiger("Op dit blad staan formulierknoppen.");
    const el = kind(d, s.as === "r" ? "Row" : "Column"), i = s.een(Number(el?.textContent)); if (!el) continue; if (i === null) { d.parentNode.remove(); continue; }
    const v = i - Number(el.textContent), anker = kind(d, "Anchor"); el.textContent = i;
    if (anker) { const g = anker.textContent.split(",").map(Number); for (const x of s.as === "r" ? [2, 6] : [0, 4]) g[x] = Math.max(0, g[x] + v); anker.textContent = g.join(", "); }
  }
}

/** Voert het uit. Lukt het niet, dan blijft het hele boek zoals het was en komt er een fout met uitleg. */
export async function verplaats(boek, blad, as, op, n) {
  if (blad.vast || boek.alleenLezen) throw new Error("Dit blad is beveiligd.");
  const was = foto(boek), s = new Schuif(blad, as, op, n), { zip } = boek;
  try {
    for (const b of boek.bladen) for (const f of alle(b.data, "f")) {
      const t = f.getAttribute("t"); if (b !== blad || !["array", "dataTable"].includes(t)) continue;
      if (t === "dataTable") weiger("Op dit blad staat een gegevenstabel.");
      const ref = f.getAttribute("ref") ?? f.parentNode.getAttribute("r"); let x, y; verwijzingen(ref, (_, p, q) => { x = p[as]; y = (q ?? p)[as]; return [p, q]; });
      if (n > 0 ? op > x && op <= y : op <= y && s.tot > x && !(s.weg(x) && s.weg(y))) weiger("Hier staat een formule die bij een groep cellen hoort.");
      const naar = s.plek(ref); if (naar) f.setAttribute("ref", naar);
    }
    const relPad = blad.pad.replace(/([^/]+)$/, "_rels/$1.rels"), rels = await zip.xml(relPad), delen = [];
    for (const r of alle(rels, "Relationship")) {
      if (r.getAttribute("TargetMode") === "External") continue; const soort = r.getAttribute("Type").split("/").pop(), pad = new URL(r.getAttribute("Target"), `http://x/${blad.pad}`).pathname.slice(1);
      if (soort === "pivotTable") weiger("Op dit blad staat een draaitabel."); if (!KENT.includes(soort)) weiger("Op dit blad staat iets wat we hier niet kunnen verschuiven.");
      if (["drawing", "vmlDrawing", "comments", "threadedComment", "table"].includes(soort)) delen.push([soort, pad]);
    }
    const metNamen = boek.bladen.some((b) => alle(b.data, "f").some((f) => f.textContent.includes("["))) || alle(boek.werk, "definedName").some((d) => d.textContent.includes("["));
    for (const [soort, pad] of delen) {
      let doc; try { doc = await zip.xml(pad); } catch { weiger("Op dit blad staat iets wat we hier niet kunnen lezen."); } if (!doc) continue;
      if (soort === "table") tabel(s, doc, metNamen); else if (soort === "drawing") tekening(s, doc); else if (soort === "vmlDrawing") briefjes(s, doc); else opmerkingen(s, doc);
      await zip.zet(pad, doc);
    }
    for (const pad of [...zip.delen.keys()]) {
      if (/^xl\/charts\/chart[^/]*\.xml$/.test(pad)) { const doc = await zip.xml(pad); let anders = false; for (const f of alle(doc, "f")) { const x = s.formule(f.textContent); if (x !== f.textContent) { f.textContent = x; anders = true; } } if (anders) await zip.zet(pad, doc); }
      if (/^xl\/pivotCache\/pivotCacheDefinition\d*\.xml$/.test(pad)) { const doc = await zip.xml(pad), w = alle(doc, "worksheetSource")[0]; if (w?.getAttribute("sheet")?.toLowerCase() === s.naam && w.hasAttribute("ref")) { const p = s.plek(w.getAttribute("ref")); if (!p) weiger("Een draaitabel rekent met deze cellen."); if (p !== w.getAttribute("ref")) { w.setAttribute("ref", p); await zip.zet(pad, doc); } } }
    }
    for (const d of alle(boek.werk, "definedName")) {
      const eigen = d.hasAttribute("localSheetId") ? alle(boek.werk, "sheet")[d.getAttribute("localSheetId")]?.getAttribute("name") : undefined; d.textContent = s.formule(d.textContent, eigen);
      // Een afdrukbereik dat weg is, is geen afdrukbereik meer.
      if (/^_xlnm\./.test(d.getAttribute("name")) && d.textContent.includes("#REF!")) d.remove();
    }
    const namen = alle(boek.werk, "definedNames")[0]; if (namen && !namen.children.length) namen.remove();

    for (const b of boek.bladen) {
      const teken = b === blad; let anders = teken; const zet = (f, x) => { if (x !== f.textContent) { f.textContent = x; anders = true; } };
      // Gedeelde formules krijgen elk hun eigen: na het schuiven zijn ze niet meer allemaal gelijk.
      const eerste = new Map(); for (const c of b.cellen.values()) { const f = kind(c.el, "f"); if (f?.getAttribute("t") === "shared" && f.textContent) eerste.set(f.getAttribute("si"), { r: c.r, k: c.k, f: f.textContent }); }
      const nieuw = []; for (const c of b.cellen.values()) {
        const f = kind(c.el, "f"); if (!f) continue; const g = f.getAttribute("t") === "shared" ? eerste.get(f.getAttribute("si")) : null; if (f.getAttribute("t") === "shared" && !g) weiger("Een formule op dit blad kunnen we niet lezen.");
        const t = g ? schuif(g.f, c.r - g.r, c.k - g.k) : f.textContent; nieuw.push([f, g, t, s.formule(t, b.naam)]);
      }
      if (teken || nieuw.some(([, , t, x]) => t !== x)) for (const [f, g, , x] of nieuw) { if (g) for (const a of ["t", "si", "ref"]) f.removeAttribute(a); zet(f, x); }
      for (const h of alle(b.doc, "hyperlink")) if (h.hasAttribute("location")) { const l = h.getAttribute("location"), x = s.formule(l, b.naam); if (x !== l && !x.includes("#REF!")) { h.setAttribute("location", x); anders = true; } }
      if (teken) { cellen(s, b); omheen(s, b); }
      else for (const f of ["formula", "formula1", "formula2", "f"].flatMap((x) => alle(b.doc, x))) if (!f.children.length && !b.data?.contains(f)) zet(f, s.formule(f.textContent, b.naam));
      if (anders) { b.laad(b.doc); b.gewijzigd = true; }
    }
    boek.herreken(); return was;
  } catch (e) { terug(boek, was); throw e; }
}

/** Hoe het hele boek er nu voor staat, om er precies zo naar terug te gaan. */
export function foto(boek) { return { delen: new Map(boek.zip.delen), werk: boek.werk.cloneNode(true), bladen: boek.bladen.map((b) => [b, b.doc.cloneNode(true), b.gewijzigd]) }; }
export function terug(boek, was) {
  boek.zip.delen = was.delen; boek.werk = was.werk;
  for (const [b, doc] of was.bladen) { b.laad(doc); b.gewijzigd = true; }
  boek.herreken();
}
