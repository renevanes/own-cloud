/**
 * Tabellen en plaatjes in een Word-document zetten, en rijen en kolommen erbij of eraf (word.js). We maken het stuk zoals het in het
 * bestand hoort en laten Word.teken… het tonen; bij het opslaan gaat het dan dezelfde weg als wat er al stond.
 */
const WML = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TEK = "http://schemas.openxmlformats.org/drawingml/2006", WP = `${TEK}/wordprocessingDrawing`, A = `${TEK}/main`, PIC = `${TEK}/picture`;
const alle = (el, naam) => (el ? [...el.getElementsByTagNameNS("*", naam)] : []), kind = (el, naam) => [...(el?.children ?? [])].find((c) => c.localName === naam) ?? null;
const som = (l) => l.reduce((a, b) => a + b, 0), EMU = 635, MAX_KOL = 63;

/** Hoe breed de tekst op de pagina is, in twintigsten van een punt. */
export function tekstBreedte(w) {
  const s = [...w.lijf.children].filter((c) => c.localName === "sectPr").at(-1), g = (n, a) => Number(w.val(kind(s, n), a)), kol = g("cols", "num") || 1;
  const b = (g("pgSz", "w") - g("pgMar", "left") - g("pgMar", "right") - (kol - 1) * (g("cols", "space") || 0)) / kol; return b > 1000 ? Math.floor(b) : 9026;
}
/** Een nieuwe tabel, klaar om in het vel te zetten. */
export function nieuweTabel(w, rijen, kolommen) {
  const m = (n, a, ...in_) => { const e = w.maak(n, a); e.append(...in_); return e; }, totaal = tekstBreedte(w), b = Math.floor(totaal / kolommen);
  const rand = m("tblBorders", {}, ...["top", "left", "bottom", "right", "insideH", "insideV"].map((x) => m(x, { val: "single", sz: 4, space: 0, color: "auto" })));
  const t = m("tbl", {}, m("tblPr", {}, m("tblW", { w: b * kolommen, type: "dxa" }), rand, m("tblLayout", { type: "fixed" }), m("tblCellMar", {}, m("left", { w: 108, type: "dxa" }), m("right", { w: 108, type: "dxa" }))), m("tblGrid", {}, ...Array.from({ length: kolommen }, () => m("gridCol", { w: b }))));
  for (let r = 0; r < rijen; r++) t.append(m("tr", {}, ...Array.from({ length: kolommen }, () => m("tc", {}, m("tcPr", {}, m("tcW", { w: b, type: "dxa" })), m("p", {}, m("pPr", {}, m("spacing", { before: 40, after: 40 })))))));
  return open(w.tekenBlok(t));
}
const open = (el) => { for (const c of el.matches("td") ? [el] : el.querySelectorAll("[data-vak]")) c.contentEditable = "true"; return el; };

/** Rijen en kolommen van de tabel waar `td` in staat. Geeft de cel terug waar de cursor heen kan, of null als de tabel weg is. */
export function vormTabel(w, td, wat) {
  const t = td.closest("table"), tr = td.parentElement, el = w.blok[t.dataset.t]; if (wat === "weg") { t.remove(); return null; }
  const vreemd = (ouder, mag) => [...ouder.children].some((c) => !["bookmarkStart", "bookmarkEnd", ...mag].includes(c.localName));
  if (vreemd(el, ["tblPr", "tblGrid", "tr"]) || [...t.rows].some((r) => { const x = w.rij[r.dataset.rij]; return vreemd(x, ["tblPrEx", "trPr", "tc"]) || ["gridBefore", "gridAfter", "ins", "del"].some((n) => kind(kind(x, "trPr"), n)); }))
    throw new Error("Deze tabel zit te ingewikkeld in elkaar om hier rijen of kolommen te wijzigen. Doe dit in Word of LibreOffice.");
  const kolommen = Math.max(...[...t.rows].map((r) => som([...r.cells].map((c) => c.colSpan)))); let breed = t.dataset.raster?.split(",").map(Number) ?? [...(kind(el, "tblGrid")?.children ?? [])].filter((c) => c.localName === "gridCol").map((c) => Number(w.val(c, "w")));
  if (breed.length !== kolommen || breed.some((x) => !(x > 0))) breed = Array(kolommen).fill(Math.floor((som(breed.filter((x) => x > 0)) || tekstBreedte(w)) / kolommen));
  const totaal = som(breed), begin = (c) => som([...c.parentElement.cells].slice(0, c.cellIndex).map((x) => x.colSpan)), op = begin(td), eind = op + td.colSpan;
  /** Een lege cel zoals zijn buur. */
  const cel = (bron, loopt = false) => {
    const oud = w.cel[bron.dataset.c], c = w.maak("tc"), pr = kind(oud, "tcPr")?.cloneNode(true) ?? w.maak("tcPr"); for (const n of ["vMerge", "hMerge", "cnfStyle", "cellIns", "cellDel", "cellMerge", "tcPrChange"]) kind(pr, n)?.remove(); if (loopt) w.plaats(pr, w.maak("vMerge"), ["vMerge", "tcBorders", "shd", "noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark"]);
    const p = w.maak("p"), pPr = kind(kind(oud, "p"), "pPr")?.cloneNode(true); for (const n of ["sectPr", "pPrChange", "numPr"]) kind(pPr, n)?.remove(); if (pPr) p.append(pPr); c.append(pr, p); return c;
  };
  const merk = (c) => { const v = kind(kind(w.cel[c.dataset.c], "tcPr"), "vMerge"); return v ? w.val(v) ?? "continue" : ""; };
  let naar = td;
  if (wat === "boven" || wat === "onder") {
    const bron = w.rij[tr.dataset.rij], x = bron.cloneNode(false), onder = tr.nextElementSibling; for (const a of [...x.attributes]) if (/paraId|textId/.test(a.name)) x.removeAttributeNode(a);
    for (const n of ["tblPrEx", "trPr"]) { const k = kind(bron, n)?.cloneNode(true); for (const weg of ["tblHeader", "cnfStyle"]) kind(k, weg)?.remove(); if (k?.children.length) x.append(k); }
    // Loopt een samengevoegde cel hier door, dan hoort de nieuwe rij erbij.
    const loopt = (c) => { if (wat === "boven") return merk(c) === "continue"; const o = onder && [...onder.cells].find((y) => begin(y) === begin(c)); return !!o && merk(o) === "continue"; };
    for (const c of tr.cells) x.append(cel(c, loopt(c)));
    const nieuw = open(w.tekenRij(x)); [...tr.cells].forEach((c, i) => { nieuw.cells[i].colSpan = c.colSpan; }); tr[wat === "boven" ? "before" : "after"](nieuw); naar = nieuw.cells[td.cellIndex];
  } else if (wat === "links" || wat === "rechts") {
    if (kolommen >= MAX_KOL) throw new Error("Meer kolommen passen niet in een Word-tabel."); const g = wat === "links" ? op : eind;
    for (const r of t.rows) {
      let at = 0, klaar = false; const buur = [...r.cells].find((c) => begin(c) <= (wat === "links" ? op : eind - 1) && begin(c) + c.colSpan > (wat === "links" ? op : eind - 1));
      for (const c of [...r.cells]) { if (at < g && at + c.colSpan > g) { c.colSpan++; klaar = true; break; } if (at === g) { klaar = true; const n = maakCel(c); c.before(n); break; } at += c.colSpan; }
      if (!klaar && at === g) r.append(maakCel(r.cells[r.cells.length - 1]));
      function maakCel(anders) { const n = open(w.tekenCel(cel(buur ?? anders))); n.colSpan = 1; if (r === tr) naar = n; return n; }
    }
    breed.splice(g, 0, breed[wat === "links" ? op : eind - 1]);
  } else {
    if (wat === "rij-weg") { naar = (tr.nextElementSibling ?? tr.previousElementSibling)?.cells[0] ?? null; tr.remove(); }
    else {
      naar = td.nextElementSibling ?? td.previousElementSibling;
      for (const r of [...t.rows]) { let at = 0; for (const c of [...r.cells]) { const s = c.colSpan, raak = Math.max(0, Math.min(at + s, eind) - Math.max(at, op)); at += s; if (raak === s) c.remove(); else if (raak) c.colSpan = s - raak; } if (!r.cells.length) r.remove(); }
      breed.splice(op, eind - op);
    }
    if (!t.rows.length) { t.remove(); return null; } if (!naar?.isConnected) naar = t.rows[0].cells[0];
  }
  // De tabel houdt zijn breedte.
  const f = totaal / som(breed); t.dataset.raster = breed.map((x) => Math.max(1, Math.round(x * f))).join(); return naar;
}

/** Een foto kleiner maken voor in een document. Opnieuw opslaan haalt ook de plek en andere gegevens uit de foto. */
async function klein(bestand) {
  let b; try { b = await createImageBitmap(bestand, { imageOrientation: "from-image" }); } catch { throw new Error("Dit plaatje kan hier niet worden gelezen. Kies een jpg of png."); }
  const f = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * f)); c.height = Math.max(1, Math.round(b.height * f));
  const g = c.getContext("2d"), maat = { b: b.width, h: b.height }, naar = (type) => new Promise((ok) => c.toBlob(ok, type, 0.85)); g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height); b.close();
  let uit = bestand.type === "image/jpeg" ? null : await naar("image/png");
  if (!uit || uit.size > 2e6) { g.globalCompositeOperation = "destination-over"; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); uit = await naar("image/jpeg"); }
  return { ...maat, type: uit.type, eind: uit.type === "image/png" ? "png" : "jpeg", bytes: new Uint8Array(await uit.arrayBuffer()) };
}
/** Een plaatje als blokje om in een alinea te zetten; `deel` is hoeveel van de breedte er hooguit is (in een tabel minder dan 1). */
export async function nieuwPlaatje(w, bestand, deel = 1) {
  if (w.ns !== WML) throw new Error("In dit soort Word-bestand kunnen we geen plaatjes zetten."); const p = await klein(bestand);
  let i = 1; while (w.beelden.has(`rIdEC${i}`) || w.doel.has(`rIdEC${i}`) || w.zip.heeft(`${w.map}media/eigen${i}.${p.eind}`)) i++; const id = `rIdEC${i}`;
  w.nieuwBeeld.set(id, { bytes: p.bytes, type: p.type, eind: p.eind, pad: `${w.map}media/eigen${i}.${p.eind}` }); w.beelden.set(id, URL.createObjectURL(new Blob([p.bytes], { type: p.type })));
  const hooguit = tekstBreedte(w) * EMU * deel, schaal = Math.min(1, hooguit / (p.b * 9525), 7_200_000 / (p.h * 9525)), cx = Math.round(p.b * 9525 * schaal), cy = Math.round(p.h * 9525 * schaal);
  w.plaatjeNr = Math.max(w.plaatjeNr ?? 0, ...alle(w.doc, "docPr").map((x) => Number(x.getAttribute("id")) || 0)) + 1; const n = w.plaatjeNr;
  const x = new DOMParser().parseFromString(`<w:r xmlns:w="${WML}" xmlns:r="${OFFICE}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}"><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="${PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, "application/xml");
  return w.blokje([w.doc.importNode(x.documentElement, true)]);
}
/** Eén gewoon plaatje, geen groep of tekening: alleen daarvan kunnen we de maat wijzigen. */
export const isPlaatje = (w, span) => { const n = w.vast[span.dataset.a] ?? []; return n.flatMap((x) => alle(x, "pic")).length === 1 && n.flatMap((x) => alle(x, "extent")).length === 1; };
/** Hetzelfde plaatje op een ander deel van de breedte. */
export function maatPlaatje(w, span, deel) {
  const nodes = w.vast[span.dataset.a].map((n) => n.cloneNode(true)), maat = nodes.flatMap((n) => alle(n, "extent"))[0], cx = Number(maat.getAttribute("cx")), cy = Number(maat.getAttribute("cy")), nx = Math.round(tekstBreedte(w) * EMU * deel), ny = Math.round((cy * nx) / cx);
  for (const e of [maat, ...nodes.flatMap((n) => alle(n, "xfrm")).map((x) => kind(x, "ext"))]) if (e) { e.setAttribute("cx", nx); e.setAttribute("cy", ny); }
  const nieuw = w.blokje(nodes); span.replaceWith(nieuw); return nieuw;
}
