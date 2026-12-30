import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { eenStuk } from "/shared/tekstverschil.js";
import { CODE, CURSIEF, DOOR, kaleTekst, leesRegel, LOS, VET, zonderTekst } from "/shared/wikitekst.js";
import * as B from "./bewerken.js";
import { beeld, esc, lees, letters } from "./lezen.js";
import { merkVanElement, uitHtml, uitPlat } from "./plakken.js";

/**
 * Het vak waarin je een pagina schrijft: wat je typt ziet er meteen uit zoals het wordt. Eén regel tekst is één blok in het scherm; wat er met de regels
 * gebeurt staat in bewerken.js. Gewone letters laat dit vak aan de browser over, want alleen dan werken het toetsenbord van een telefoon, de spellingcontrole
 * en dode toetsen; daarna leest het de regel terug. Al het andere (Enter, plakken, over regels heen weghalen) doet het zelf.
 *
 * Naar buiten doet het alsof het een gewoon tekstvak is (value, setRangeText, selectionStart …), zodat samen typen (features/samen.js) het zo kan gebruiken.
 */
const plek = (r, o = 0) => ({ r, o }), zelfde = (a, b) => a.r === b.r && a.o === b.o, HAAST = 600, TERUG = 200;

export function maakVeld(el, { ding, bijlagen, bij, bijKeuze, bestanden, opdracht, samen }) {
  let regels = [""], a = plek(0), f = plek(0), gekozen = null, merken = null, stelt = false, voorSamen = null, uit = true, verleden = [], toekomst = [], laatst = { soort: "", op: 0, r: -1 }, mensen = [];
  const van = () => (B.eerder(a, f) <= 0 ? a : f), tot = () => (B.eerder(a, f) <= 0 ? f : a), leeg = () => zelfde(a, f), hier = () => document.activeElement === el;
  // Soms komt dit seintje nog voor de browser zijn cursor verzette: even wachten. Meestal was `input` dan al eerder en is er niets meer te doen.
  let gezien = []; const kijker = new MutationObserver((r) => { gezien.push(...r); setTimeout(() => { if (gezien.length && !stelt) naInvoer(); }); });
  const zelfGedaan = () => { gezien = []; kijker.takeRecords(); };

  // ───────── Van tekst naar scherm ─────────

  const NAAM = { inhoud: ["inhoud", "Hier komt vanzelf de inhoud van deze pagina"], paginas: ["wiki", "Hier komen vanzelf de pagina's hieronder"] };
  function binnen(regel) {
    const { b, s } = B.open(regel), t = (x) => (x.length ? letters(x, { ding, schrijven: true }) + (x.at(-1).b ? "<br>" : "") : "<br>");
    if (b.soort === "beeld") return beeld(b, bijlagen()); if (b.soort === "lijn") return "<hr>"; if (NAAM[b.soort]) return `<span class="wiki-vanzelf">${icoon(NAAM[b.soort][0])}${NAAM[b.soort][1]}</span>`;
    if (b.soort !== "rij") return t(s); const vakken = [[]]; for (const x of s) if (x.rand) vakken.push([]); else vakken.at(-1).push(x); return vakken.map((v) => `<div class="w-td">${t(v)}</div>`).join("");
  }
  const meet = document.createElement("template"), netjes = (h) => { meet.innerHTML = h; return meet.innerHTML; };
  function vul(blok, regel) {
    const b = leesRegel(regel), h = netjes(binnen(regel)), d = blok.dataset; blok._bron = regel; blok.className = "w-r"; d.s = b.soort; d.v = b.vak; d.d = b.diep; if (b.aan) d.aan = "1"; else delete d.aan; if (b.kop) d.kop = "1"; else delete d.kop;
    if (blok.getAttribute("style")) blok.removeAttribute("style"); if (zonderTekst(b.soort)) blok.contentEditable = "false"; else blok.removeAttribute("contenteditable"); if (/^kop/.test(b.soort)) { blok.setAttribute("role", "heading"); blok.setAttribute("aria-level", Number(b.soort[3]) + 1); } else { blok.removeAttribute("role"); blok.removeAttribute("aria-level"); }
    if (blok.innerHTML !== h) blok.innerHTML = h;
  }
  /** Alleen de blokken die anders zijn opnieuw. */
  function teken() {
    for (const n of [...el.childNodes]) if (n.nodeType !== 1 || n._bron === undefined) n.remove();
    const k = el.children, n = regels.length, m = k.length; let v = 0, z = 0; while (v < n && v < m && k[v]._bron === regels[v]) v++; while (z < n - v && z < m - v && k[m - 1 - z]._bron === regels[n - 1 - z]) z++;
    const oud = m - v - z, nieuw = n - v - z; for (let i = 0; i < Math.min(oud, nieuw); i++) vul(k[v + i], regels[v + i]);
    if (nieuw > oud) { const erbij = document.createDocumentFragment(); for (let i = oud; i < nieuw; i++) { const blok = document.createElement("div"); vul(blok, regels[v + i]); erbij.append(blok); } el.insertBefore(erbij, k[v + oud] ?? null); } else for (let i = oud; i > nieuw; i--) k[v + nieuw].remove();
    randen(); zelfGedaan();
  }
  /** De cijfers van een lijst, en waar een vak, een tabel of een stuk code begint en ophoudt. */
  function randen() {
    const n = []; let vorig = null; const zet = (d, k, w) => { if (w === undefined || w === false) { if (k in d) delete d[k]; } else if (d[k] !== String(w)) d[k] = w; };
    for (const blok of el.children) {
      const d = blok.dataset, diep = Number(d.d), lijst = /^(punt|nummer|vink)$/.test(d.s), groep = d.v || (/^(code|rij)$/.test(d.s) ? d.s : ""); if (!lijst || vorig?.v !== d.v) n.length = 0; n.length = Math.min(n.length, diep + 1);
      zet(d, "n", d.s === "nummer" ? (n[diep] = (n[diep] ?? 0) + 1) : ((n[diep] = 0), undefined)); const begin = !groep || vorig?.groep !== groep; zet(d, "eerst", !!groep && begin); if (vorig) zet(vorig.d, "laatst", !!vorig.groep && begin); vorig = { d, v: d.v, groep };
    }
    if (vorig) zet(vorig.d, "laatst", !!vorig.groep); zet(el.dataset, "leeg", regels.length === 1 && !regels[0]); if (el.firstElementChild) zet(el.firstElementChild.dataset, "hint", regels.length === 1 && !regels[0] ? "Begin met typen, of tik op het plusje voor een foto, tabel of link." : undefined);
  }

  // ───────── Van scherm naar tekst ─────────

  /** De regels die in een blok staan. Meestal één; heeft de browser er zelf iets in gesplitst, dan meer. */
  function uitBlok(n) {
    if (n.nodeType === 3) return n.data.trim() ? n.data.split(/\r?\n/).map((t) => B.dicht({ b: { soort: "tekst", vak: "" }, s: [{ t, m: 0, l: "" }] })) : [];
    if (n.nodeType !== 1) return []; const d = n.dataset; if (d.s && zonderTekst(d.s)) return n._bron === undefined ? [] : [n._bron];
    const b = { soort: d.s || "tekst", vak: d.v ?? "", diep: Number(d.d) || 0, aan: !!d.aan, kop: !!d.kop }, lijnen = [[]]; let nieuweRegel = false;
    const bijzet = (x) => { if (nieuweRegel) { lijnen.push([]); nieuweRegel = false; } lijnen.at(-1).push(x); };
    (function loop(k, m, l) {
      for (const x of k.childNodes) {
        if (x.nodeType === 3) x.data.split(/\r?\n/).forEach((t, i) => { if (i) nieuweRegel = true; if (t) bijzet({ t, m, l }); });
        else if (x.nodeType !== 1) continue; else if (x.dataset.b) bijzet({ t: LOS, m, l: "", b: x.dataset.b }); else if (x.tagName === "BR") nieuweRegel = true;
        else if (x.classList.contains("w-td")) { nieuweRegel = false; if (x.previousElementSibling) bijzet({ t: "\u001f", m: 0, l: "", rand: true }); loop(x, m, l); nieuweRegel = false; }
        else if (/^(DIV|P|LI|H\d|BLOCKQUOTE)$/.test(x.tagName)) { if (lijnen.at(-1).length) nieuweRegel = true; loop(x, m, l); nieuweRegel = true; } else loop(x, merkVanElement(x, m), x.tagName === "A" ? x.getAttribute("href") ?? l : l);
      }
    })(n, 0, "");
    if (b.soort === "rij") return [B.dicht({ b, s: lijnen.flat() })];
    return lijnen.map((s, i) => B.dicht({ b: i && /^kop/.test(b.soort) ? { soort: "tekst", vak: b.vak } : b, s }));
  }
  /** Hoeveel tekens er in een blok voor deze plek staan. */
  function teller(blok, node, off) {
    let n = 0, klaar = false;
    (function loop(x) {
      if (klaar) return; if (x.nodeType === 3) { if (x === node) { n += Math.min(off, x.length); klaar = true; } else n += x.length; return; } if (x.nodeType !== 1) return;
      if (x !== blok && x.dataset.b) { if (x.contains(node)) { n += node === x && !off ? 0 : 1; klaar = true; } else n += 1; return; } if (x.classList.contains("w-td") && x.previousElementSibling) n += 1;
      for (let i = 0; i < x.childNodes.length; i++) { if (x === node && i === off) { klaar = true; return; } loop(x.childNodes[i]); if (klaar) return; } if (x === node) klaar = true;
    })(blok); return n;
  }
  function plekVan(node, off) {
    if (node === el) { const blok = el.children[off]; if (blok) return plek(off); const r = Math.max(0, regels.length - 1); return plek(r, B.lengte(regels[r])); }
    let blok = node; while (blok && blok.parentNode !== el) blok = blok.parentNode; if (!blok) return null; const r = [].indexOf.call(el.children, blok); if (r < 0) return null; return plek(r, zonderTekst(blok.dataset.s) ? 0 : teller(blok, node, off));
  }
  /** Waar een plek in het scherm zit: { node, off }. */
  function domVan(p) {
    const blok = el.children[Math.min(p.r, el.children.length - 1)]; if (!blok) return { node: el, off: 0 }; if (zonderTekst(blok.dataset.s)) return { node: el, off: p.r }; let n = p.o, uit = null;
    (function loop(x) {
      const kinderen = [...x.childNodes];
      for (const [i, k] of kinderen.entries()) {
        if (uit) return; if (k.nodeType === 3) { if (n <= k.length) uit = { node: k, off: n }; else n -= k.length; continue; } if (k.nodeType !== 1 || k.tagName === "BR") continue;
        if (k.dataset.b) { if (!n) uit = { node: x, off: i }; else if (!(n -= 1)) uit = kinderen[i + 1]?.nodeType === 3 ? { node: kinderen[i + 1], off: 0 } : { node: x, off: i + 1 }; continue; }
        if (k.classList.contains("w-td")) { if (k.previousElementSibling) n -= 1; const voor = n; loop(k); if (!uit && !n) uit = { node: k, off: voor ? k.childNodes.length : 0 }; continue; } loop(k);
      }
    })(blok); return uit ?? { node: blok, off: blok.firstChild?.tagName === "BR" ? 0 : blok.childNodes.length };
  }
  function zetKeuze(a2, f2, schuif = true) {
    a = a2; f = f2; gekozen = null; if (zonderTekst(leesRegel(regels[f.r]).soort) && leeg()) return kies(f.r, schuif); toonGekozen();
    if (hier()) { const s = getSelection(), x = domVan(a), y = domVan(f); if (s.anchorNode !== x.node || s.anchorOffset !== x.off || s.focusNode !== y.node || s.focusOffset !== y.off) s.setBaseAndExtent(x.node, x.off, y.node, y.off); if (schuif) inBeeld(); }
    meld();
  }
  /** Een foto, lijn of inhoudsopgave kiezen: die heeft geen letters waar een cursor tussen kan staan. */
  function kies(r, schuif = true) { a = f = plek(r); gekozen = r; toonGekozen(); if (hier()) { getSelection().setBaseAndExtent(el, r, el, r + 1); if (schuif) el.children[r]?.scrollIntoView({ block: "nearest" }); } meld(); }
  function toonGekozen() { for (const x of el.querySelectorAll(":scope > .gekozen")) x.classList.remove("gekozen"); if (gekozen !== null) el.children[gekozen]?.classList.add("gekozen"); zelfGedaan(); }
  function leesKeuze() {
    const s = getSelection(); if (!s.rangeCount || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return false;
    if (gekozen !== null && s.anchorNode === el && s.anchorOffset === gekozen) return true; const x = plekVan(s.anchorNode, s.anchorOffset), y = plekVan(s.focusNode, s.focusOffset); if (!x || !y) return false; if (gekozen !== null) { gekozen = null; toonGekozen(); }
    // Met alles gekozen (Ctrl en A) staat het eind op het vak zelf.
    if (!zelfde(x, a) || !zelfde(y, f)) merken = null; a = x; f = y; return true;
  }
  const doosVan = (p) => { const x = domVan(p), r = document.createRange(); try { r.setStart(x.node, x.off); r.collapse(true); } catch { return null; } return r.getClientRects()[0] ?? (x.node.nodeType === 1 ? x.node : x.node.parentElement)?.getBoundingClientRect() ?? null; };
  function inBeeld() { const rol = el.closest(".wiki-rol"), x = doosVan(f); if (!rol || !x) return; const v = rol.getBoundingClientRect(), hoog = Math.min(x.height, 40); if (x.top + hoog > v.bottom - 24) rol.scrollTop += x.top + hoog - v.bottom + 48; else if (x.top < v.top + 8) rol.scrollTop -= v.top - x.top + 24; }

  // ───────── Wijzigen ─────────

  function onthoud(soort) {
    const nu = Date.now(), door = soort === "typ" && laatst.soort === "typ" && nu - laatst.op < HAAST && laatst.r === f.r; laatst = { soort, op: nu, r: f.r }; if (door) return;
    verleden.push({ regels, a, f }); if (verleden.length > TERUG) verleden.shift(); toekomst = [];
  }
  /** Een bewerking uit bewerken.js toepassen. */
  function doe(u, soort = "doe", getypt = false) {
    if (!u || uit) return false; const anders = u.regels !== regels && (u.regels.length !== regels.length || u.regels.some((t, i) => t !== regels[i])); if (anders) { onthoud(soort); regels = u.regels; teken(); }
    merken = null; if (u.kies) kies(u.van.r); else zetKeuze(u.van, u.tot); if (anders) { toonMensen(); bij(getypt); } return true;
  }
  /** Eerst weg wat er gekozen is. */
  const plaats = () => { if (leeg()) return { regels, van: f }; return B.weg(regels, van(), tot()); };
  function draai(uitStapel, naar) { const s = uitStapel.pop(); if (!s || uit) return; naar.push({ regels, a, f }); regels = s.regels; laatst = { soort: "", op: 0, r: -1 }; teken(); zetKeuze(s.a, s.f); toonMensen(); bij(false); }
  /** Hoe wat je nu typt eruit hoort te zien, met welke link. Achter een link typ je gewoon verder. */
  function stijlHier(r = regels, p = van()) { const l = B.linkBij(r, p); return [merken ?? B.merkVan(r, p, p), l && p.o > l.van.o && p.o < l.tot.o ? l.adres : ""]; }
  function typ(t) { if (gekozen !== null) return doe(B.typ(regels, plek(gekozen), t)); const w = leeg() ? null : B.merkVan(regels, van(), tot()), p = plaats(), [m, l] = stijlHier(p.regels, p.van); return doe(B.typ(p.regels, p.van, t, merken ?? w ?? m, l), "typ", leeg()); }
  function zetRegels(erin) { if (!erin.length) return; if (gekozen !== null) return doe(B.zetRegels(regels, plek(gekozen), erin)); const p = plaats(); return doe(B.zetRegels(p.regels, p.van, erin)); }
  function enter(zacht) {
    if (gekozen !== null) return doe(B.enter(regels, plek(gekozen))); let p = plaats(); if (leeg()) { const l = B.vanzelfLink(p.regels, p.van); if (l) p = l; } return doe(B.enter(p.regels, p.van, zacht), "enter", true);
  }
  const weg = () => (gekozen !== null ? doe(B.regelWeg(regels, gekozen)) : leeg() ? false : doe(B.weg(regels, van(), tot())));

  /** De browser veranderde zelf iets: die blokken teruglezen. */
  function naInvoer(e) {
    const vuil = new Set(); for (const m of [...gezien.splice(0), ...kijker.takeRecords()]) { let n = m.target; while (n && n !== el && n.parentNode !== el) n = n.parentNode; if (n && n !== el) vuil.add(n); }
    if (uit) return teken();
    const s = getSelection(), focus = s.rangeCount && el.contains(s.focusNode) ? s : null, nieuw = []; let p = null;
    [...el.childNodes].forEach((n) => {
      const r = nieuw.length, eigen = n._bron !== undefined && !vuil.has(n); if (eigen) nieuw.push(n._bron); else nieuw.push(...uitBlok(n));
      if (!focus || !(n === focus.focusNode || n.contains(focus.focusNode))) return; let o = n.nodeType === 3 ? focus.focusOffset : zonderTekst(n.dataset?.s) ? 0 : teller(n, focus.focusNode, focus.focusOffset), i = r; while (i < nieuw.length - 1 && o > B.lengte(nieuw[i])) o -= B.lengte(nieuw[i++]); p = plek(Math.min(i, Math.max(0, nieuw.length - 1)), o);
    });
    if (!nieuw.length) nieuw.push(""); p ??= plek(Math.min(f.r, nieuw.length - 1), 0); p.o = Math.min(p.o, B.lengte(nieuw[p.r]));
    const was = voorSamen ?? { regels, merken }, anders = nieuw.length !== regels.length || nieuw.some((t, i) => t !== regels[i]);
    if (stelt) { if (anders) { if (!verleden.length || verleden.at(-1).regels !== was.regels) onthoud("typ"); regels = nieuw; [...el.children].forEach((x, i) => { if (vuil.has(x)) x._bron = regels[i]; }); a = f = p; randen(); zelfGedaan(); toonMensen(); bij(true); } return; }
    let na = { regels: nieuw, van: p, tot: p }, spatie = false;
    if (nieuw.length === was.regels.length && nieuw[p.r] !== was.regels[p.r]) {
      // Wat er net bij kwam: de opmaak die je koos, en een link houdt op waar hij ophield.
      const tekst = (r) => B.open(r).s.map((x) => x.t).join(""), stuk = eenStuk(tekst(was.regels[p.r]), tekst(nieuw[p.r]), p.o);
      if (stuk?.erin) {
        const v = plek(p.r, stuk.van), z = plek(p.r, stuk.van + stuk.erin.length), l = B.linkBij(was.regels, v); spatie = / $/.test(stuk.erin) && z.o === p.o;
        if (was.merken !== null) for (const bit of [VET, CURSIEF, DOOR, CODE]) if ((B.merkVan(na.regels, v, z) & bit) !== (was.merken & bit)) na = { ...na, regels: B.merk(na.regels, v, z, bit).regels };
        if (l && v.o === l.tot.o) na = { ...na, regels: B.koppel(na.regels, v, z, "").regels };
      }
    }
    if (na.regels.some((t, i) => t !== regels[i]) || na.regels.length !== regels.length) { if (!voorSamen) onthoud(e?.inputType?.startsWith("insertText") || !e ? "typ" : "weg"); regels = na.regels; for (const n of vuil) if (n.parentNode === el) n._bron = null; merken = null; teken(); a = f = na.van; herstel(); toonMensen(); bij(true); }
    else { for (const n of vuil) if (n.parentNode === el) n._bron = null; teken(); a = f = na.van; herstel(); }
    voorSamen = null; const zelf = spatie && (B.vanzelf(regels, f) ?? spatieLink()); if (zelf) doe(zelf, "vanzelf", true); else { if (spatie === false && e?.data === "/" && regels[f.r] === "/") opdracht("invoegen"); else if (e?.data === "[" && B.open(regels[f.r]).s.map((x) => x.t).join("").slice(0, f.o).endsWith("[[")) opdracht("zoeklink"); meld(); }
  }
  const spatieLink = () => { const u = B.vanzelfLink(regels, plek(f.r, f.o - 1)); return u && { ...u, van: f, tot: f }; };
  /** Na het opnieuw tekenen de cursor terug waar hij stond. */
  function herstel() { if (!hier()) return; const s = getSelection(), y = domVan(f); if (s.focusNode !== y.node || s.focusOffset !== y.off || !s.isCollapsed) { const n = plekVan(s.focusNode, s.focusOffset); if (!n || !zelfde(n, f) || !el.contains(s.focusNode)) s.setBaseAndExtent(y.node, y.off, y.node, y.off); } }

  // ───────── Toetsen, plakken en kiezen ─────────

  /** Mag de browser deze letter zelf neerzetten? Naast een los ding en aan het eind van een link gaat dat mis. */
  function gewoon() { if (merken !== null || !leeg() || gekozen !== null) return false; const { b, s } = B.open(regels[f.r]); if (zonderTekst(b.soort) || !s.length || B.linkBij(regels, f)?.tot.o === f.o) return false; let n = 0; for (const x of s) { if (x.b && (n === f.o || n + 1 === f.o)) return false; n += x.t.length; } return true; }
  const MERK = { formatBold: VET, formatItalic: CURSIEF, formatStrikeThrough: DOOR };
  el.addEventListener("beforeinput", (e) => {
    const t = e.inputType; if (uit) return e.preventDefault(); if (e.isComposing || /omposition/.test(t)) { if (!stelt && gekozen !== null) { /* boven een gekozen foto typen: op een nieuwe regel */ doe(B.enter(regels, plek(gekozen))); } return; }
    leesKeuze(); const nee = () => { if (e.cancelable) e.preventDefault(); return e.cancelable; };
    if (/^history/.test(t)) { if (!samen()) { nee(); if (t === "historyUndo") draai(verleden, toekomst); else draai(toekomst, verleden); } return; }
    if (t === "insertText") { if (gewoon() || e.data === null || !nee()) return; typ(e.data); const zelf = e.data === " " && (B.vanzelf(regels, f) ?? spatieLink()); if (zelf) doe(zelf, "vanzelf", true); else if (e.data === "/" && regels[f.r] === "/") opdracht("invoegen"); return; }
    if (t === "insertParagraph" || t === "insertLineBreak") { if (nee()) enter(t === "insertLineBreak"); return; }
    if (t === "insertReplacementText") { const r = e.getTargetRanges()[0], v = r && plekVan(r.startContainer, r.startOffset), z = r && plekVan(r.endContainer, r.endOffset), nieuw = e.dataTransfer?.getData("text/plain") || e.data; if (!v || !z || !nieuw || !nee()) return; a = v; f = z; const m = B.merkVan(regels, v, z), l = B.linkBij(regels, plek(v.r, v.o + 1)), p = B.weg(regels, v, z); doe(B.typ(p.regels, p.van, nieuw, m, l && l.van.o <= v.o && l.tot.o >= z.o ? l.adres : ""), "vervang", true); return; }
    if (/^delete/.test(t)) {
      if (t === "deleteByCut" || t === "deleteByDrag") return nee(); if (gekozen !== null || !leeg()) { if (nee()) weg(); return; }
      const vooruit = /Forward/.test(t), lang = B.lengte(regels[f.r]); if (!vooruit && f.o === 0) { if (nee()) doe(B.terug(regels, f.r), "weg", true); return; } if (vooruit && f.o === lang) { if (nee()) doe(B.vooruit(regels, f.r), "weg", true); return; }
      const r = e.getTargetRanges()[0]; let v = r && plekVan(r.startContainer, r.startOffset), z = r && plekVan(r.endContainer, r.endOffset); if (!v || !z || zelfde(v, z)) { v = plek(f.r, f.o - (vooruit ? 0 : 1)); z = plek(f.r, f.o + (vooruit ? 1 : 0)); }
      const x = B.open(regels[f.r]), los = B.open(B.stuk(regels, plek(f.r, Math.max(0, f.o - 1)), plek(f.r, Math.min(lang, f.o + 1)))[0]).s.some((y) => y.b || y.rand); if (v.r === z.r && x.b.soort !== "rij" && !los && z.o - v.o < lang) return;
      if (x.b.soort === "rij") { const k = B.vakBij(regels[f.r], f.o); v = plek(f.r, v.r < f.r ? k.van : Math.max(v.o, k.van)); z = plek(f.r, z.r > f.r ? k.tot : Math.min(z.o, k.tot)); } if (nee()) doe(B.weg(regels, v, z), "weg", true); return;
    }
    if (MERK[t]) { nee(); return merk(MERK[t]); } if (t !== "insertFromPaste" || e.cancelable) nee();
  });
  el.addEventListener("input", (e) => { if (!(e.isComposing || /omposition/.test(e.inputType ?? "")) || !stelt) naInvoer(e); else naInvoer(e); });
  el.addEventListener("compositionstart", () => { leesKeuze(); if (!leeg() && van().r !== tot().r) weg(); stelt = true; voorSamen = { regels, merken }; });
  el.addEventListener("compositionend", (e) => { stelt = false; naInvoer({ inputType: "insertText", data: e.data }); });
  const naast = (d) => { const r = gekozen + d; if (r < 0 || r >= regels.length) return; if (zonderTekst(leesRegel(regels[r]).soort)) kies(r); else { const p = plek(r, d < 0 ? B.lengte(regels[r]) : 0); zetKeuze(p, p); } };
  el.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || uit) return; const mod = (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey), k = e.key.toLowerCase(), stop = (g) => { e.preventDefault(); g(); }; leesKeuze();
    if (mod && !e.altKey) {
      if (k === "z" || k === "y") { if (samen()) return; return stop(() => (k === "y" || e.shiftKey ? draai(toekomst, verleden) : draai(verleden, toekomst))); }
      if (k === "b") return stop(() => merk(VET)); if (k === "i") return stop(() => merk(CURSIEF)); if (k === "e") return stop(() => merk(CODE)); if (k === "x" && e.shiftKey) return stop(() => merk(DOOR)); if (k === "k") return stop(() => opdracht("link")); if (k === "s") return stop(() => opdracht("bewaar")); if (k === "u") return e.preventDefault();
      if (k === "enter") return stop(() => (leesRegel(regels[f.r]).soort === "vink" ? vink(f.r) : opdracht("klaar")));
    }
    if (mod && e.altKey && /^Digit[0-3]$/.test(e.code)) return stop(() => soort(e.code === "Digit0" ? "tekst" : `kop${e.code[5]}`));
    if (gekozen !== null) {
      if (/^Arrow(Up|Left)$/.test(e.key)) return stop(() => naast(-1)); if (/^Arrow(Down|Right)$/.test(e.key)) return stop(() => naast(1)); if (e.key === "Backspace" || e.key === "Delete") return stop(weg); if (e.key === "Enter") return stop(() => enter()); if (e.key.length === 1 && !mod && !e.altKey) return stop(() => typ(e.key));
      return;
    }
    if (e.key === "Tab" && !mod && !e.altKey) { const d = e.shiftKey ? -1 : 1, { b } = B.open(regels[f.r]); if (b.soort === "rij") return stop(() => doe(B.volgendVak(regels, f, d))); if (b.soort === "code" && d > 0) return stop(() => typ("  ")); const u = B.dieper(regels, van(), tot(), d); if (u) stop(() => doe({ ...u, van: a, tot: f })); return; }
    if (e.shiftKey || mod || e.altKey || !leeg()) return; const laatsteHier = f.o === B.lengte(regels[f.r]);
    if (e.key === "ArrowRight" && laatsteHier && (merken ?? B.merkVan(regels, f, f)) & CODE && B.open(regels[f.r]).b.soort !== "code") return stop(() => { merken = 0; meld(); });
    // In een tabel gaat de browser met pijl omlaag naar het vak ernaast; hier naar het vak eronder.
    if (/^Arrow(Up|Down)$/.test(e.key) && B.isRij(regels[f.r])) { const d = e.key === "ArrowUp" ? -1 : 1, r = f.r + d; if (!opRand(d)) return; if (regels[r] === undefined) return d > 0 ? stop(() => naarEind(true)) : undefined; if (B.isRij(regels[r])) return stop(() => { const { k, van: v } = B.vakBij(regels[f.r], f.o), naar = B.vakBij(regels[r], 0).aantal > k ? B.kolom(regels[r], k) : B.kolom(regels[r], 99), p = plek(r, Math.min(naar.tot, naar.van + f.o - v)); zetKeuze(p, p); }); if (!zonderTekst(leesRegel(regels[r]).soort)) return stop(() => { const p = plek(r, d < 0 ? B.lengte(regels[r]) : 0); zetKeuze(p, p); }); }
    // Een foto of lijn slaat de browser over: die kiezen we zelf.
    const d = e.key === "ArrowRight" && laatsteHier || e.key === "ArrowDown" && opRand(1) ? 1 : e.key === "ArrowLeft" && !f.o || e.key === "ArrowUp" && opRand(-1) ? -1 : 0, r = f.r + d; if (d && regels[r] !== undefined && zonderTekst(leesRegel(regels[r]).soort)) stop(() => kies(r));
  });
  /** Staat de cursor op de bovenste of onderste regel van dit blok? */
  function opRand(d) { const x = doosVan(f), n = domVan(f).node, blok = ((n.nodeType === 1 ? n : n.parentElement).closest(".w-td") ?? el.children[f.r]).getBoundingClientRect(); return !!x && (d > 0 ? blok.bottom - x.bottom < x.height : x.top - blok.top < x.height); }

  function kopie(e) {
    leesKeuze(); const v = gekozen !== null ? plek(gekozen) : van(), z = gekozen !== null ? v : tot(); if (gekozen === null && leeg()) return false; const s = B.stuk(regels, v, z), tekst = s.join("\n"); e.preventDefault();
    e.clipboardData.setData("text/plain", kaleTekst(tekst)); e.clipboardData.setData("text/html", `<div data-eigen-wiki="${esc(JSON.stringify(s))}">${lees(tekst, { ding })}</div>`); return true;
  }
  el.addEventListener("copy", kopie); el.addEventListener("cut", (e) => { if (kopie(e) && !uit) weg(); });
  el.addEventListener("paste", (e) => {
    const c = e.clipboardData; if (!c) return; e.preventDefault(); if (uit) return; leesKeuze(); const html = c.getData("text/html"), t = c.getData("text/plain"), files = [...c.files];
    if (files.length && !t.trim()) return bestanden(files); const kaal = t.trim();
    if (/^https?:\/\/\S+$/i.test(kaal)) { const hash = kaal.startsWith(`${cloudAdres()}/#`) ? kaal.slice(cloudAdres().length + 1) : ""; if (/^#(deel\/[a-z-]+\/[\w-]+|(taken|notities|bestanden)\/\d+)$/.test(hash)) return opdracht("ding", hash); if (!leeg()) return doe(B.koppel(regels, van(), tot(), kaal)); }
    const inCode = gekozen === null && B.open(regels[f.r]).b.soort === "code", r = html && !inCode ? uitHtml(html, (nr) => nr in bijlagen()) : []; zetRegels(r.length ? r : inCode ? t.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((x) => `\t${x.replace(/\t/g, "    ")}`) : uitPlat(t));
  });
  el.addEventListener("dragstart", (e) => e.preventDefault());
  el.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); el.classList.add("sleept"); } }); el.addEventListener("dragleave", () => el.classList.remove("sleept"));
  el.addEventListener("drop", (e) => { e.preventDefault(); el.classList.remove("sleept"); const files = [...(e.dataTransfer?.files ?? [])]; if (!files.length || uit) return; const p = plekBij(e.clientX, e.clientY); if (p) { el.focus(); zetKeuze(p, p); } bestanden(files); });
  function plekBij(x, y) { const c = document.caretPositionFromPoint?.(x, y), r = c ? null : document.caretRangeFromPoint?.(x, y), n = c?.offsetNode ?? r?.startContainer; return n && el.contains(n) ? plekVan(n, c?.offset ?? r.startOffset) : null; }
  el.addEventListener("pointerdown", (e) => {
    if (uit) return; const blok = e.target.closest?.(".w-r"), r = blok?.parentNode === el ? [].indexOf.call(el.children, blok) : -1;
    if (r >= 0 && zonderTekst(blok.dataset.s)) { e.preventDefault(); el.focus({ preventScroll: true }); return kies(r); }
    // Het vakje van een af te vinken regel staat vóór de letters.
    if (r >= 0 && blok.dataset.s === "vink") { const rand = blok.getBoundingClientRect().left + parseFloat(getComputedStyle(blok).paddingLeft); if (e.clientX < rand && e.clientX > rand - 34) { e.preventDefault(); return vink(r); } }
    if (gekozen !== null) { gekozen = null; toonGekozen(); }
    // Onder de laatste regel tikken: daar kun je altijd verder, ook onder een foto of tabel.
    if (e.target === el && el.lastElementChild && e.clientY > el.lastElementChild.getBoundingClientRect().bottom) { e.preventDefault(); el.focus({ preventScroll: true }); naarEind(true); }
  });
  el.addEventListener("mousedown", (e) => { if (!uit && zonderTekst(e.target.closest?.(".w-r")?.dataset.s ?? "tekst")) e.preventDefault(); }); el.addEventListener("click", (e) => { if (e.target.closest("a, button")) e.preventDefault(); });
  const naarEind = (nieuw) => { const r = regels.length - 1, s = leesRegel(regels[r]).soort; if (nieuw && (zonderTekst(s) || s === "rij" || s === "code")) return doe({ regels: [...regels, ""], van: plek(r + 1), tot: plek(r + 1) }); const p = plek(r, B.lengte(regels[r])); zetKeuze(p, p); };
  const opKeuze = () => { if (stelt || !hier() || !leesKeuze()) return; meld(); }; document.addEventListener("selectionchange", opKeuze);
  el.addEventListener("focus", () => { if (gekozen === null) return; kies(gekozen, false); }); el.addEventListener("blur", () => meld());

  // ───────── Knoppen ─────────

  function merk(bit) { if (gekozen !== null) return; if (leeg()) { merken = (merken ?? B.merkVan(regels, f, f)) ^ bit; return meld(); } doe({ ...B.merk(regels, van(), tot(), bit), van: a, tot: f }); }
  const soort = (naar) => doe({ ...B.soort(regels, van(), tot(), naar) }), vak = (naar) => doe({ ...B.vak(regels, van(), tot(), naar) }), vink = (r) => { const t = B.open(regels[r]); const nieuw = regels.slice(); nieuw[r] = B.dicht({ b: { ...t.b, aan: !t.b.aan }, s: t.s }); doe({ regels: nieuw, van: a, tot: f }); };
  function meld() {
    if (uit) return; const r = gekozen ?? f.r, b = leesRegel(regels[r] ?? ""); bijKeuze({ soort: b.soort, vak: b.vak, diep: b.diep, merk: gekozen !== null ? 0 : merken ?? B.merkVan(regels, van(), tot()), link: gekozen === null && leeg() ? B.linkBij(regels, f) : null, tabel: gekozen === null && b.soort === "rij", gekozen: gekozen === null ? null : { r, ...b }, keuze: gekozen === null && !leeg(), terug: verleden.length > 0, verder: toekomst.length > 0 });
  }

  // ───────── Wie er nog meer in schrijft ─────────

  const laag = document.createElement("div"); laag.className = "meetypen"; laag.setAttribute("aria-hidden", "true"); laag.dataset.geenIcoon = ""; laag.append(document.createElement("div")); el.after(laag);
  let tekent = false; function toonMensen() { if (tekent) return; tekent = true; requestAnimationFrame(() => { tekent = false; tekenMensen(); }); }
  function tekenMensen() {
    const vlak = laag.firstChild; laag.hidden = !mensen.length || uit; vlak.replaceChildren(); if (laag.hidden) return; Object.assign(laag.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
    const nul = el.getBoundingClientRect(), zoom = nul.width / el.offsetWidth || 1, zet = (klas, x, breed) => { const i = document.createElement("i"); i.className = klas; Object.assign(i.style, { left: `${(x.left - nul.left) / zoom}px`, top: `${(x.top - nul.top) / zoom}px`, height: `${x.height / zoom}px`, ...(breed ? { width: `${x.width / zoom}px` } : {}) }); vlak.append(i); return i; };
    for (const m of mensen) {
      const v = vanIndex(m.van), z = vanIndex(m.tot); if (!zelfde(v, z)) { const [p, q] = B.eerder(v, z) < 0 ? [v, z] : [z, v], x = domVan(p), y = domVan(q), r = document.createRange(); r.setStart(x.node, x.off); r.setEnd(y.node, y.off); for (const doos of [...r.getClientRects()].slice(0, 60)) zet("keuze", doos, true); }
      const doos = doosVan(z); if (!doos) continue; const i = zet("cursor", doos.height > 60 ? { left: doos.left, top: doos.top, height: 22 * zoom } : doos), naam = document.createElement("b"); naam.textContent = m.naam; if ((doos.top - nul.top) / zoom < 22) naam.className = "onder"; if ((doos.left - nul.left) / nul.width > 0.6) naam.classList.add("links"); if (m.vers) i.classList.add("vers"); i.append(naam);
    }
  }
  const maat = new ResizeObserver(toonMensen); maat.observe(el);

  // ───────── Als een gewoon tekstvak ─────────

  const naarIndex = (p) => { let n = 0; for (let i = 0; i < p.r; i++) n += regels[i].length + 1; return n + B.naarTeken(regels[p.r], p.o); };
  function vanIndex(i) { let r = 0; while (r < regels.length - 1 && i > regels[r].length) i -= regels[r++].length + 1; return plek(r, B.vanTeken(regels[r], i)); }
  /** Een stuk van de hele tekst vervangen, met je cursor op dezelfde plek. */
  function vervang(erin, v, z) {
    const was = [naarIndex(a), naarIndex(f)], oud = gekozen, schuif = (i) => (i <= v ? i : i >= z ? i + erin.length - (z - v) : Math.min(i, v + erin.length)); let r1 = 0, i1 = v; while (r1 < regels.length - 1 && i1 > regels[r1].length) i1 -= regels[r1++].length + 1; let r2 = r1, i2 = i1 + z - v; while (r2 < regels.length - 1 && i2 > regels[r2].length) i2 -= regels[r2++].length + 1;
    const nieuw = regels.slice(); nieuw.splice(r1, r2 - r1 + 1, ...(regels[r1].slice(0, i1) + erin + regels[r2].slice(i2)).split("\n")); regels = nieuw; teken(); const [x, y] = was.map((i) => vanIndex(schuif(i))); if (oud !== null && leesRegel(regels[x.r]).soort !== "tekst" && zonderTekst(leesRegel(regels[x.r]).soort)) kies(x.r, false); else zetKeuze(x, y, false); toonMensen();
  }
  Object.defineProperties(el, {
    value: { configurable: true, get: () => regels.join("\n"), set: (t) => { const s = eenStuk(regels.join("\n"), String(t)); if (s) vervang(s.erin, s.van, s.tot); } },
    selectionStart: { configurable: true, get: () => naarIndex(van()) }, selectionEnd: { configurable: true, get: () => naarIndex(tot()) },
  });
  el.setRangeText = (erin, v, z) => vervang(erin, v, z); el.setSelectionRange = (v, z) => zetKeuze(vanIndex(v), vanIndex(z));

  kijker.observe(el, { childList: true, subtree: true, characterData: true }); teken();
  return {
    /** Een andere tekst, zonder geschiedenis. */
    begin(tekst, schrijven) { uit = !schrijven; el.contentEditable = String(!!schrijven); regels = String(tekst).split("\n"); verleden = []; toekomst = []; merken = gekozen = null; a = f = plek(0); mensen = []; teken(); },
    /** Mag je hier nu schrijven? */
    schrijven(mag) { if (uit === !mag) return; uit = !mag; el.contentEditable = String(!!mag); },
    focus(eind) { el.focus({ preventScroll: !eind }); if (eind) naarEind(); else if (gekozen === null) zetKeuze(a, f, false); },
    heeft: hier, merk, soort, vak, vink: () => vink(f.r), dieper: (d) => { const u = B.dieper(regels, van(), tot(), d); if (u) doe({ ...u, van: a, tot: f }); }, kaal: () => { if (leeg()) { merken = 0; return meld(); } doe({ ...B.kaal(regels, van(), tot()), van: a, tot: f }); },
    /** Hele regels erbij, bijvoorbeeld een foto of een tabel. `ipv` = in plaats van het teken waarmee je het venster opende. */
    zet(erin) { zetRegels(erin); }, ding(bron) { const p = plaats(); const u = B.zetLos(p.regels, gekozen !== null ? plek(gekozen) : p.van, bron); doe(u); },
    /** De laatste tekens voor de cursor weg, als ze dit zijn ("/" of "[["). */
    slik(t) { if (gekozen !== null || !leeg()) return; const s = B.open(regels[f.r]).s.map((x) => x.t).join(""); if (s.slice(0, f.o).endsWith(t)) doe(B.weg(regels, plek(f.r, f.o - t.length), f)); },
    /** De gekozen woorden, voor een link of een opmerking. */
    gekozenTekst: () => (gekozen !== null || leeg() ? "" : kaleTekst(B.stuk(regels, van(), tot()).join("\n"))),
    link(adres, tekst) {
      const l = leeg() ? B.linkBij(regels, f) : null; if (l) { if (!adres || tekst === undefined || tekst === l.tekst) return doe({ ...B.koppel(regels, l.van, l.tot, adres), van: f, tot: f }); const p = B.weg(regels, l.van, l.tot); return doe(B.typ(p.regels, p.van, tekst, 0, adres)); }
      if (!leeg() && (tekst === undefined || tekst === this.gekozenTekst())) return doe({ ...B.koppel(regels, van(), tot(), adres), van: tot(), tot: tot() }); const p = plaats(); return doe(B.typ(p.regels, p.van, tekst || adres.replace(/^(https?:\/\/|mailto:|tel:)/i, ""), 0, adres));
    },
    tabel(wat) { if (wat === "nieuw") return zetRegels(B.nieuweTabel()) && this.eersteVak(); const g = { "rij-erbij": B.rijErbij, "rij-weg": B.rijWeg, "kolom-erbij": B.kolomErbij, "kolom-weg": B.kolomWeg, kop: B.kopRij, weg: B.tabelWeg }[wat]; doe(g(regels, f)); },
    eersteVak() { const t = B.tabelBij(regels, f.r); if (t) zetKeuze(plek(t.van), plek(t.van)); },
    /** Iets aan een gekozen foto veranderen; `null` = weg. */
    foto(om) { if (gekozen === null) return; if (!om) return weg(); const r = gekozen, x = B.open(regels[r]), nieuw = regels.slice(); nieuw[r] = B.dicht({ b: { ...x.b, ...om }, s: [] }); doe({ regels: nieuw, van: plek(r), tot: plek(r) }); },
    /** Een foto of tabel een plek omhoog of omlaag. */
    schuif(d) { const r = gekozen ?? f.r, naar = r + d; if (naar < 0 || naar >= regels.length) return; const nieuw = regels.slice(); [nieuw[r], nieuw[naar]] = [nieuw[naar], nieuw[r]]; doe({ regels: nieuw, van: plek(naar, gekozen === null ? f.o : 0), tot: plek(naar, gekozen === null ? f.o : 0) }); },
    terug: () => { if (samen()) el.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true })); else draai(verleden, toekomst); }, verder: () => { if (samen()) el.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyRedo", bubbles: true, cancelable: true })); else draai(toekomst, verleden); },
    /** Dingen heten nu misschien anders, of er kwam een bijlage bij. */
    verfris() { for (const blok of [...el.children]) if (blok.querySelector("[data-b]") || blok.dataset.s === "beeld") { const h = netjes(binnen(blok._bron)); if (blok.innerHTML !== h && !(stelt && blok.contains(getSelection().focusNode))) { const erin = hier() && blok.contains(getSelection().focusNode); blok.innerHTML = h; if (erin) zetKeuze(a, f, false); } } zelfGedaan(); },
    mensen(lijst) { mensen = regels.length > 3000 ? [] : lijst; toonMensen(); }, meld,
    weg() { document.removeEventListener("selectionchange", opKeuze); kijker.disconnect(); maat.disconnect(); },
  };
}
