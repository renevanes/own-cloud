/**
 * Documenten lezen die we niet bewerken: oud Word, Excel en PowerPoint (.doc, .xls, .ppt), OpenDocument (.odt, .ods, .odp),
 * PowerPoint (.pptx), rtf, een bewaarde e-mail, een zip en een webpagina (leesmail.js). Tekst met eenvoudige opmaak, en met `beelden` ook de
 * plaatjes die erin zitten. Overgenomen uit de Documentlezer van René Tools.
 *
 * Het resultaat is een lijst blokken, zonder scherm, zodat de server er ook de tekst om te zoeken uit haalt (src/documenttekst.ts):
 *   { soort: "kop"|"alinea"|"punt"|"sectie", niveau, stukken: [{ t, b, i, u, s, link }] } of { soort: "tabel", rijen: [[stukken]] },
 *   { soort: "beeld", type, bytes } of { soort: "bestand", naam, grootte, i } (bestanden[i].haal() geeft de inhoud)
 * Een bestand van een ander kan kapot of kwaadaardig zijn: elke lus heeft een grens en er komt nooit HTML uit.
 */
import { Zip } from "./zip.js";

export const LEESBAAR = /\.(docm|doc|dot|rtf|odt|ott|ods|ots|odp|otp|xls|xlt|ppt|pps|pptx|ppsx|eml|msg|zip|html?|xml)$/i;
const MAX_TEKENS = 2_000_000, MAX_BLOKKEN = 20_000, MAX_RIJEN = 2_000, MAX_KOLOMMEN = 60, MAX_BEELDEN = 200;
const KAPOT = "Dit bestand is beschadigd of kan hier niet worden gelezen.", DICHT = "Dit bestand is beveiligd met een wachtwoord.";

class Model {
  blokken = []; tekens = 0; afgekapt = false; bestanden = []; beelden = 0;
  constructor(metBeeld) { this.metBeeld = metBeeld; }
  /** De bytes van een plaatje, of waar het in de zip staat. */
  beeld(waar) { if (this.metBeeld && waar && this.beelden < MAX_BEELDEN) { this.beelden++; this.blokken.push(typeof waar === "string" ? { soort: "beeld", pad: waar } : { soort: "beeld", bytes: waar }); } }
  vol() { if (this.tekens > MAX_TEKENS || this.blokken.length > MAX_BLOKKEN) this.afgekapt = true; return this.afgekapt; }
  erbij(soort, inhoud, niveau = 0) {
    const stukken = netjes(inhoud); if (!stukken.length || this.vol()) return;
    this.tekens += stukken.reduce((n, x) => n + x.t.length, 0); this.blokken.push({ soort, niveau, stukken });
  }
  tabel(rijen) {
    rijen = rijen.slice(0, MAX_RIJEN).map((r) => r.slice(0, MAX_KOLOMMEN).map(netjes)); while (rijen.length && rijen.at(-1).every((c) => !c.length)) rijen.pop();
    const breed = Math.max(0, ...rijen.map((r) => r.findLastIndex((c) => c.length) + 1)); if (!breed || this.vol()) return;
    rijen = rijen.map((r) => Array.from({ length: breed }, (_, i) => r[i] ?? [])); this.tekens += rijen.flat(2).reduce((n, x) => n + x.t.length, 0); this.blokken.push({ soort: "tabel", rijen });
  }
}
/** Losse stukken met dezelfde opmaak aan elkaar, zonder tekens die niets betekenen. */
function netjes(inhoud) {
  const uit = [];
  for (const x of typeof inhoud === "string" ? [{ t: inhoud }] : inhoud) {
    const t = x.t.replace(/[\0-\x08\x0b-\x1f\ufeff]/g, ""), v = uit.at(-1); if (!t) continue;
    if (v && !v.b === !x.b && !v.i === !x.i && !v.u === !x.u && !v.s === !x.s && (v.link ?? "") === (x.link ?? "")) v.t += t; else uit.push({ ...x, t });
  }
  return uit.some((x) => x.t.trim()) ? uit : [];
}

/** Wat voor plaatje het is, naar de eerste bytes. Andere soorten (oude Windows-tekeningen, svg) laten we weg. */
const beeldSoort = (b) => (b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x47 && b[1] === 0x49 ? "image/gif" : b[0] === 0x52 && b[8] === 0x57 ? "image/webp" : "");

export async function leesDocument(buffer, naam, { beelden = false } = {}) {
  const b = new Uint8Array(buffer), m = new Model(beelden), mail = () => import("./leesmail.js"), eind = /\.(\w+)$/.exec(naam)?.[1].toLowerCase();
  try {
    if (b[0] === 0x7b && b[1] === 0x5c) rtf(b, m); // {\rtf, ook als het .doc heet
    else if (b[0] === 0x50 && b[1] === 0x4b) { if (eind === "zip") (await mail()).zipLijst(Zip.lees(b), m); else await ingepakt(b, m); }
    else if (b[0] === 0xd0 && b[1] === 0xcf) {
      const f = new Oud(b);
      if (f.heeft("WordDocument")) doc(f, m); else if (f.heeft("Workbook") || f.heeft("Book")) xls(f, m); else if (f.heeft("PowerPoint Document")) ppt(f, m); else if (f.heeft("__properties_version1.0")) (await mail()).msg(f, m); else throw new Error(f.heeft("EncryptedPackage") ? DICHT : KAPOT);
    } else if (/^html?$/.test(eind)) (await mail()).webpagina(b, m); else if (eind === "xml") { for (const r of (await mail()).ontcijferTekst(b, b[0] === 0xff ? "utf-16le" : "").split(/\r?\n/)) m.erbij("alinea", r); }
    else if (eind === "eml" && (await mail()).isMail(b)) (await mail()).eml(b, m); else throw new Error(KAPOT);
  } catch (e) { if (e instanceof RangeError || e instanceof TypeError) throw new Error(KAPOT); throw e; }
  const blokken = m.blokken.filter((x) => x.soort !== "beeld" || (x.type = beeldSoort(x.bytes ?? [])));
  return { blokken, bestanden: m.bestanden, afgekapt: m.afgekapt, naam };
}
/** Alleen de tekst, om in te zoeken. */
export const platteTekst = ({ blokken }) => blokken.map((b) => (b.soort === "beeld" ? "" : b.soort === "bestand" ? b.naam : b.soort === "tabel" ? b.rijen.map((r) => r.map((c) => c.map((x) => x.t).join("")).join(" ")).join("\n") : b.stukken.map((x) => x.t).join(""))).join("\n");

const omvang = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} kB` : `${(n / 1e6).toFixed(1).replace(".", ",")} MB`);
/** Zet de blokken in `vak`, met textContent: wat er ook in het bestand staat, het blijft tekst. `open(bestand)`: iemand tikt op een bijlage. */
export function toonDocument({ blokken, afgekapt, bestanden = [] }, vak, open) {
  const maak = (soort, ouder) => ouder.appendChild(document.createElement(soort));
  const schrijf = (stukken, el) => {
    for (const x of stukken) {
      let doel = el; if (x.link) { doel = maak("a", doel); doel.href = x.link; doel.target = "_blank"; doel.rel = "noopener noreferrer"; }
      for (const k of ["b", "i", "u", "s"]) if (x[k]) doel = maak(k, doel); doel.append(x.t);
    }
  };
  for (const b of blokken) {
    if (b.soort === "beeld") { const img = maak("img", vak), url = URL.createObjectURL(new Blob([b.bytes], { type: b.type })); img.alt = ""; img.onload = () => URL.revokeObjectURL(url); img.onerror = () => { URL.revokeObjectURL(url); img.remove(); }; img.src = url; continue; }
    if (b.soort === "bestand") { const k = maak("button", vak); k.type = "button"; k.className = "ld-bestand"; maak("b", k).textContent = b.naam; maak("small", k).textContent = omvang(b.grootte); if (open) k.onclick = () => open(bestanden[b.i]); else k.disabled = true; continue; }
    if (b.soort === "tabel") { const t = maak("table", Object.assign(maak("div", vak), { className: "ld-tabel" })); for (const r of b.rijen) { const tr = maak("tr", t); for (const c of r) schrijf(c, maak("td", tr)); } continue; }
    const el = maak(b.soort === "kop" ? `h${Math.min(6, b.niveau + 1)}` : b.soort === "sectie" ? "h2" : "p", vak); if (b.soort === "sectie") el.className = "ld-sectie";
    if (b.soort === "punt") { el.className = "ld-punt"; el.style.marginLeft = `${(b.niveau + 1) * 22}px`; } schrijf(b.stukken, el);
  }
  if (!blokken.length || afgekapt) Object.assign(maak("p", vak), { className: "ld-let-op", textContent: blokken.length ? "Dit document is heel lang. Hier zie je het eerste deel." : "In dit bestand staat geen tekst." });
}

// ───────── XML in een zip: OpenDocument en PowerPoint ─────────

const LETTER = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const ontcijfer = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (h, x, d, n) => { if (n) return LETTER[n] ?? h; const c = x ? parseInt(x, 16) : Number(d); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ""; });
/** Loopt door de XML: begin(naam, attr), eind(naam) en tekst(t). De namen zijn zonder voorvoegsel, attr("style-name") ook. */
function xml(bron, { begin, eind, tekst }) {
  for (const [, dicht, naam, rest, leeg, los] of bron.matchAll(/<!--[\s\S]*?(?:-->|$)|<[?!][^<>]*>|<(\/?)([\w:.-]+)(?![\w:.-])((?:[^<>"']|"[^"<]*"|'[^'<]*')*?)(\/?)>|([^<]+)/g)) {
    if (los !== undefined) { tekst?.(ontcijfer(los)); continue; } if (!naam) continue;
    const kort = naam.slice(naam.indexOf(":") + 1); if (dicht) { eind?.(kort); continue; }
    begin?.(kort, (a) => { const m = new RegExp(`(?:^|\\s|:)${a}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(rest); return m ? ontcijfer(m[1] ?? m[2]) : ""; }); if (leeg) eind?.(kort);
  }
}
const link = (h) => (/^(https?:|mailto:)/i.test(h) ? h : "");

async function ingepakt(b, m) {
  const zip = Zip.lees(b); await uitgepakt(zip, m); let over = 80e6; const gehad = new Map();
  for (const x of m.blokken) { if (!x.pad) continue; if (!gehad.has(x.pad)) { over -= zip.delen.get(x.pad)?.grootte ?? 0; gehad.set(x.pad, over > 0 ? await zip.bytes(x.pad).catch(() => null) : null); } x.bytes = gehad.get(x.pad) ?? []; }
}
/** Naar welk bestand een nummer wijst (r:embed), bij Word en PowerPoint. */
async function wijzers(zip, van) {
  const uit = new Map(), map = van.slice(0, van.lastIndexOf("/") + 1); xml((await zip.tekst(`${map}_rels/${van.slice(map.length)}.rels`)) ?? "", { begin(n, a) { if (n === "Relationship") uit.set(a("[Ii]d"), a("Target").startsWith("/") ? a("Target").slice(1) : new URL(a("Target"), `http://x/${map}`).pathname.slice(1)); } }); return uit;
}
async function uitgepakt(zip, m) {
  if (zip.heeft("content.xml")) { if (/<(\w+:)?encryption-data/.test((await zip.tekst("META-INF/manifest.xml")) ?? "")) throw new Error(DICHT); return odf(await zip.tekst("content.xml"), (await zip.tekst("styles.xml")) ?? "", m); }
  const dias = [...zip.delen.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((x, y) => parseInt(x.slice(16), 10) - parseInt(y.slice(16), 10));
  if (dias.length) { for (const [i, n] of dias.entries()) { m.erbij("sectie", `Dia ${i + 1}`); dia(await zip.tekst(n), m, m.metBeeld ? await wijzers(zip, n) : null); if (m.vol()) return; } return; }
  if (zip.heeft("word/document.xml")) return word(await zip.tekst("word/document.xml"), m, m.metBeeld ? await wijzers(zip, "word/document.xml") : null);
  throw new Error(KAPOT);
}
/** Een dia: per vorm de alinea's; een titel wordt een kop, een tabel blijft een tabel. */
function dia(bron, m, wijst) {
  let titel = false, al = null, opmaak = {}, inT = false, rijen = null, rij = null, cel = null;
  xml(bron, {
    begin(n, a) {
      if (n === "blip") { m.beeld(wijst?.get(a("embed"))); return; }
      if (n === "sp") titel = false; else if (n === "ph") titel = /itle$/.test(a("type")); else if (n === "tbl") rijen = []; else if (n === "tr" && rijen) rij = []; else if (n === "tc" && rij) cel = [];
      else if (n === "p") al = []; else if (n === "rPr") opmaak = { b: a("b") === "1", i: a("i") === "1", u: !["", "none"].includes(a("u")) }; else if (n === "r") opmaak = {}; else if (n === "t") inT = true; else if (n === "br") al?.push({ t: "\n" });
    },
    tekst(t) { if (inT) al?.push({ t, ...opmaak }); },
    eind(n) {
      if (n === "t") inT = false; else if (n === "p" && al) { if (cel) cel.push(...(cel.length ? [{ t: "\n" }] : []), ...al); else m.erbij(titel ? "kop" : "alinea", al, titel ? 2 : 0); al = null; }
      else if (n === "tc" && cel) { rij.push(cel); cel = null; } else if (n === "tr" && rij) { rijen.push(rij); rij = null; } else if (n === "tbl" && rijen) { m.tabel(rijen); rijen = null; }
    },
  });
}
/** Word met macro's (.docm): de tekst, zonder ooit iets uit te voeren. */
function word(bron, m, wijst) {
  let al = [], o = {}, inT = false, inR = false, kop = 0, rijen = null, rij = null, cel = null, diep = 0;
  const uit = (a) => !["0", "false", "none"].includes(a("val"));
  xml(bron, {
    begin(n, a) {
      if (n === "blip") { m.beeld(wijst?.get(a("embed"))); return; }
      if (n === "p") { al = []; kop = 0; } else if (n === "pStyle") kop = Number(/^(?:heading|kop)\s?(\d)$/i.exec(a("val"))?.[1] ?? 0); else if (n === "r") { o = {}; inR = true; } else if (n === "t") inT = true; else if (n === "tab" && inR) al.push({ t: "\t" }); else if (n === "br") al.push({ t: "\n" });
      else if (inR && ["b", "i", "u"].includes(n)) o[n] = uit(a); else if (inR && n === "strike") o.s = uit(a); else if (n === "tbl" && !diep++) rijen = []; else if (n === "tr" && diep === 1) rij = []; else if (n === "tc" && diep === 1) cel = [];
    },
    tekst(t) { if (inT) al.push({ t, ...o }); },
    eind(n) {
      if (n === "t") inT = false; else if (n === "r") inR = false; else if (n === "p") { if (cel) cel.push(...(cel.length ? [{ t: "\n" }] : []), ...al); else m.erbij(kop ? "kop" : "alinea", al, kop); al = []; }
      else if (n === "tc" && diep === 1 && cel) { rij?.push(cel); cel = null; } else if (n === "tr" && diep === 1 && rij) { rijen.push(rij); rij = null; } else if (n === "tbl" && !--diep) { m.tabel(rijen); rijen = null; }
    },
  });
}

function odf(bron, stijlBron, m) {
  const stijl = new Map(); let naam = "";
  const stijlen = { begin(n, a) {
    if (n === "style") { naam = a("(?:style:)?name"); stijl.set(naam, { ...stijl.get(a("parent-style-name")) }); }
    else if (n === "text-properties" && naam) {
      const s = stijl.get(naam), vet = a("font-weight"), schuin = a("font-style"), onder = a("text-underline-style"), door = a("text-line-through-style");
      if (vet) s.b = vet === "bold" || Number(vet) >= 600; if (schuin) s.i = schuin !== "normal"; if (onder) s.u = onder !== "none"; if (door) s.s = door !== "none";
    }
  }, eind(n) { if (n === "style") naam = ""; } };
  xml(stijlBron, stijlen); xml(bron, stijlen);

  const opmaak = [{}], alineas = []; let body = false, notitie = 0, lijst = 0, blad = false, vertoning = false, titel = false, href = "", diep = 0, rijen = null, rij = null, cel = null, celKeer = 1, rijKeer = 1;
  const erbij = (t) => { if (alineas.length && !notitie) alineas.at(-1).stukken.push({ t, ...opmaak.at(-1), link: href }); };
  const erin = (a) => { const s = stijl.get(a("style-name")) ?? {}, nu = opmaak.at(-1); opmaak.push({ b: s.b || nu.b, i: s.i || nu.i, u: s.u || nu.u, s: s.s || nu.s }); };
  const keer = (v) => Math.max(1, Math.min(100_000, Number.parseInt(v, 10) || 1));
  xml(bron, {
    begin(n, a) {
      if (n === "body") body = true; if (!body || m.vol()) return; if (n === "image") { if (!notitie) m.beeld(a("href").replace(/^\.\//, "")); return; }
      if (n === "h" || n === "p") { erin(a); alineas.push({ stukken: [], kop: n === "h" ? Math.min(6, keer(a("outline-level"))) : titel ? 2 : 0 }); } else if (n === "span") erin(a); else if (n === "a") href = link(a("href"));
      else if (n === "s") erbij(" ".repeat(Math.min(100, keer(a("(?:text:)?c"))))); else if (n === "tab") erbij("\t"); else if (n === "line-break") erbij("\n"); else if (n === "note" || n === "annotation") notitie++; else if (n === "list") lijst++;
      else if (n === "spreadsheet") blad = true; else if (n === "presentation") vertoning = true; else if (n === "page" && vertoning) m.erbij("sectie", a("(?:draw:)?name") || "Dia"); else if (n === "frame") titel = a("class") === "title";
      else if (n === "table") { if (!diep++) { rijen = []; if (blad) m.erbij("sectie", a("(?:table:)?name")); } } else if (n === "table-row" && diep === 1) { rij = []; rijKeer = keer(a("number-rows-repeated")); } else if (/^(covered-)?table-cell$/.test(n) && diep === 1 && rij) { cel = []; celKeer = keer(a("number-columns-repeated")); }
    },
    tekst(t) { erbij(t.replace(/\s+/g, " ")); },
    eind(n) {
      if (n === "span") { if (opmaak.length > 1) opmaak.pop(); } else if (n === "a") href = ""; else if (n === "note" || n === "annotation") notitie = Math.max(0, notitie - 1); else if (n === "list") lijst = Math.max(0, lijst - 1); else if (n === "frame") titel = false; else if (n === "spreadsheet") blad = false;
      else if (n === "h" || n === "p") {
        if (opmaak.length > 1) opmaak.pop(); const p = alineas.pop(); if (!p) return;
        if (alineas.length) alineas.at(-1).stukken.push(...p.stukken); else if (cel) cel.push(...(cel.length && p.stukken.length ? [{ t: "\n" }] : []), ...p.stukken); else if (!diep) m.erbij(p.kop ? "kop" : lijst ? "punt" : "alinea", p.stukken, p.kop || Math.max(0, lijst - 1));
      } else if (/^(covered-)?table-cell$/.test(n) && diep === 1 && cel) { for (let i = Math.min(celKeer, MAX_KOLOMMEN - rij.length); i > 0; i--) rij.push(cel); cel = null; }
      else if (n === "table-row" && diep === 1 && rij) { const leeg = rij.every((c) => !c.length); for (let i = Math.min(rijKeer, leeg ? 20 : 50, MAX_RIJEN - rijen.length); i > 0; i--) rijen.push(rij); if (!leeg && rijen.length >= MAX_RIJEN) m.afgekapt = true; rij = null; }
      else if (n === "table" && diep && !--diep) { m.tabel(rijen); rijen = null; }
    },
  });
}

// ───────── Rtf ─────────

const WEG = new Set("fonttbl colortbl stylesheet info pict object header footer headerl headerr headerf footerl footerr footerf listtable listoverridetable rsidtbl generator xmlnstbl themedata colorschememapping datastore latentstyles fldinst bkmkstart bkmkend footnote pgdsctbl filetbl revtbl nonshppict".split(" "));
const LOS = { emdash: "—", endash: "–", bullet: "•", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", tab: "\t", line: "\n" };
function rtf(b, m) {
  const bron = Array.from({ length: Math.ceil(b.length / 8192) }, (_, i) => String.fromCharCode(...b.subarray(i * 8192, (i + 1) * 8192))).join("");
  let tabel = "windows-1252", st = { uc: 1 }, al = [], rij = [], rijen = [], inTabel = false, buf = [], sla = 0; const stapel = [];
  const spoel = () => { if (!buf.length) return; const t = new TextDecoder(tabel).decode(Uint8Array.from(buf)); buf = []; al.push({ t, b: st.b, i: st.i, u: st.u, s: st.s }); };
  const zeg = (t) => { if (st.weg) return; spoel(); if (!inTabel && rijen.length) { m.tabel(rijen); rijen = []; } al.push({ t, b: st.b, i: st.i, u: st.u, s: st.s }); };
  const klaar = () => { spoel(); if (inTabel) al.push({ t: "\n" }); else { m.erbij("alinea", al); al = []; } };
  // {, }, \'hh, \woord123, \teken, of gewone tekst.
  for (const [, haak, hex, woord, getal, teken, los] of bron.matchAll(/([{}])|\\'([\da-f]{2})|\\([a-z]{1,32})(-?\d{1,10})? ?|\\([^a-z])|([^{}\\\r\n]+)/gi)) {
    if (m.vol()) break;
    if (haak === "{") { spoel(); if (stapel.length < 500) stapel.push({ ...st }); continue; } if (haak) { spoel(); st = stapel.pop() ?? st; continue; }
    if (hex) { if (sla) sla--; else if (!st.weg) buf.push(parseInt(hex, 16)); continue; }
    if (los !== undefined) { let t = los; if (sla) { const n = Math.min(sla, t.length); sla -= n; t = t.slice(n); } if (!t || st.weg) continue; if (/[\x80-\xff]/.test(t)) { for (const c of t) buf.push(c.charCodeAt(0)); } else zeg(t); continue; }
    if (teken) { if (teken === "*") st.weg = true; else if ("\\{}".includes(teken)) zeg(teken); else if (teken === "~") zeg("\u00a0"); else if (teken === "_") zeg("-"); else if (/[\r\n]/.test(teken) && !st.weg) klaar(); continue; }
    const n = getal === undefined ? null : Number(getal);
    if (WEG.has(woord)) st.weg = true; else if (woord === "ansicpg") { try { new TextDecoder(`windows-${n}`); tabel = `windows-${n}`; } catch { /* onbekende tekentabel */ } }
    else if (["b", "i", "ul", "strike"].includes(woord)) { spoel(); st[{ ul: "u", strike: "s" }[woord] ?? woord] = n !== 0; } else if (woord === "ulnone") { spoel(); st.u = false; } else if (woord === "plain") { spoel(); st.b = st.i = st.u = st.s = false; }
    else if (woord === "uc") st.uc = Math.max(0, Math.min(10, n ?? 1)); else if (woord === "u" && n !== null) { zeg(String.fromCharCode(n & 0xffff)); sla = st.uc; }
    else if (LOS[woord]) zeg(LOS[woord]); else if (st.weg) continue; else if (["par", "sect", "page"].includes(woord)) klaar(); else if (woord === "intbl") inTabel = true; else if (woord === "pard") { spoel(); inTabel = false; }
    else if (woord === "cell") { spoel(); if (al.at(-1)?.t === "\n") al.pop(); rij.push(al); al = []; } else if (woord === "row") { spoel(); if (rij.length) rijen.push(rij); rij = []; al = []; }
  }
  spoel(); if (rijen.length) m.tabel(rijen); m.erbij("alinea", al);
}

// ───────── Oud Office: een bestand vol kleine bestandjes ─────────

class Oud {
  paden = new Map();
  constructor(b) {
    this.b = b; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); const v = this.v;
    const macht = v.getUint16(0x1e, true); if (![9, 12].includes(macht) || v.getUint16(0x20, true) !== 6) throw new Error(KAPOT);
    this.sector = 1 << macht; this.grens = v.getUint32(0x38, true); const per = this.sector / 4, aantal = v.getUint32(0x2c, true), hooguit = Math.ceil(b.length / this.sector) + 2;
    if (aantal > hooguit / per + 2) throw new Error(KAPOT);
    const plek = []; for (let k = 0; k < 109 && plek.length < aantal; k++) plek.push(v.getInt32(0x4c + k * 4, true));
    for (let d = v.getInt32(0x44, true), n = 0; d >= 0 && plek.length < aantal && n < hooguit; n++) { const o = this.bij(d); for (let k = 0; k < per - 1 && plek.length < aantal; k++) plek.push(v.getInt32(o + k * 4, true)); d = v.getInt32(o + this.sector - 4, true); }
    this.fat = new Int32Array(plek.length * per).fill(-1); plek.forEach((s, k) => { if (s >= 0) for (let j = 0; j < per && this.bij(s) + j * 4 + 4 <= b.length; j++) this.fat[k * per + j] = v.getInt32(this.bij(s) + j * 4, true); });
    const lijst = this.keten(v.getInt32(0x30, true)), lv = new DataView(lijst.buffer), items = [];
    for (let o = 0; o + 128 <= lijst.length && items.length < 20_000; o += 128) {
      let naam = ""; for (let k = 0; k + 2 < Math.min(64, lv.getUint16(o + 0x40, true)); k += 2) naam += String.fromCharCode(lv.getUint16(o + k, true));
      items.push({ naam, soort: lijst[o + 0x42], links: lv.getInt32(o + 0x44, true), rechts: lv.getInt32(o + 0x48, true), kind: lv.getInt32(o + 0x4c, true), start: lv.getInt32(o + 0x74, true), grootte: lv.getUint32(o + 0x78, true) });
    }
    if (items[0]?.soort !== 5) throw new Error(KAPOT);
    const mini = this.keten(v.getInt32(0x3c, true)), mv = new DataView(mini.buffer); this.minifat = Int32Array.from({ length: mini.length >> 2 }, (_, k) => mv.getInt32(k * 4, true)); this.mini = this.keten(items[0].start);
    const gezien = new Set(), rij = [[items[0].kind, ""]];
    while (rij.length) { const [i, map] = rij.pop(), it = items[i]; if (!it || gezien.has(i)) continue; gezien.add(i); if (it.soort === 2 && !this.paden.has(map + it.naam)) this.paden.set(map + it.naam, it); else if (it.soort === 1) rij.push([it.kind, `${map}${it.naam}/`]); rij.push([it.links, map], [it.rechts, map]); }
  }
  bij(s) { return (s + 1) * this.sector; }
  keten(start, klein = false) {
    const maat = klein ? 64 : this.sector, tabel = klein ? this.minifat : this.fat, van = klein ? this.mini : this.b, uit = [], gezien = new Uint8Array(tabel.length);
    for (let s = start; s >= 0 && s < tabel.length && !gezien[s]; s = tabel[s]) { gezien[s] = 1; const o = klein ? s * 64 : this.bij(s); if (o >= van.length) break; uit.push(van.subarray(o, o + maat)); }
    const b = new Uint8Array(uit.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of uit) { b.set(x, at); at += x.length; } return b;
  }
  heeft(naam) { return this.paden.has(naam); }
  stroom(naam) { const it = this.paden.get(naam); return it ? this.keten(it.start, it.grootte < this.grens).slice(0, it.grootte) : null; }
}
const CP1252 = new TextDecoder("windows-1252"), breedTekst = new TextDecoder("utf-16le"), kijk = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** n tekens van twee bytes, of van één byte. */
const letters = (b, o, n, breed) => (breed ? breedTekst.decode(b.subarray(o, o + n * 2)) : CP1252.decode(b.subarray(o, o + n)));

function doc(f, m) {
  const w = f.stroom("WordDocument"), v = kijk(w); if (w.length < 0x1aa || v.getUint16(0, true) !== 0xa5ec) throw new Error(KAPOT);
  const vlag = v.getUint16(0x0a, true); if (vlag & 0x100) throw new Error(DICHT);
  const t = f.stroom(vlag & 0x200 ? "1Table" : "0Table"); if (!t) throw new Error(KAPOT);
  const tv = kijk(t), lang = v.getUint32(0x4c, true), fc = v.getUint32(0x1a2, true), lcb = v.getUint32(0x1a6, true); let tekst = "";
  if (lcb && fc + lcb <= t.length) {
    let p = fc; const eind = fc + lcb; while (p < eind && t[p] === 1) p += 3 + tv.getUint16(p + 1, true);
    if (t[p] === 2) {
      const n = Math.floor((tv.getUint32(p + 1, true) - 4) / 12); p += 5; if (n > 1_000_000 || p + n * 12 + 4 > t.length) throw new Error(KAPOT);
      for (let k = 0; k < n && tekst.length < Math.min(lang, MAX_TEKENS); k++) {
        const aantal = Math.max(0, Math.min(tv.getUint32(p + (k + 1) * 4, true) - tv.getUint32(p + k * 4, true), lang - tekst.length)), plek = tv.getUint32(p + (n + 1) * 4 + k * 8 + 2, true);
        tekst += plek & 0x40000000 ? letters(w, (plek & 0x3fffffff) / 2, aantal, false) : letters(w, plek, aantal, true);
      }
    }
  }
  if (!tekst) { const van = v.getUint32(0x18, true); tekst = letters(w, van, Math.min(lang, v.getUint32(0x1c, true) - van), false); }
  // Tekens van Word: 0d alinea, 07 cel of rij, 0b regel, 0c pagina, 13 tot 15 een veld (de code weg, de uitkomst blijft).
  let al = "", rij = [], rijen = []; const velden = [];
  for (const c of tekst) {
    if (m.vol()) return;
    if (c === "\x13") { velden.push(true); continue; } if (c === "\x14") { if (velden.length) velden[velden.length - 1] = false; continue; } if (c === "\x15") { velden.pop(); continue; } if (velden.includes(true)) continue;
    if (c === "\r" || c === "\f") { if (rij.length) { al += "\n"; continue; } if (rijen.length) { m.tabel(rijen); rijen = []; } m.erbij("alinea", al); al = ""; }
    else if (c === "\x07") { if (!al && rij.length) { rijen.push(rij); rij = []; } else { rij.push([{ t: al }]); al = ""; } } else al += c === "\x0b" ? "\n" : c === "\x1e" ? "-" : c === "\t" || c >= " " ? c : "";
  }
  if (rij.length) rijen.push(rij); if (rijen.length) m.tabel(rijen); m.erbij("alinea", al);
}

function xls(f, m) {
  const b = f.stroom("Workbook") ?? f.stroom("Book"), v = kijk(b), u16 = (o) => v.getUint16(o, true), namen = [], teksten = [], bladen = []; let blad = null, begonnen = 0, wacht = null;
  const getal = (n) => (Number.isFinite(n) ? String(Number(n.toPrecision(15))).replace(".", ",") : ""), rk = (o) => { const x = v.getInt32(o, true); let n; if (x & 2) n = x >> 2; else { const d = new DataView(new ArrayBuffer(8)); d.setInt32(4, x & ~3, true); n = d.getFloat64(0, true); } return getal(x & 1 ? n / 100 : n); };
  const cel = (r, k, t) => { if (blad && t && r < MAX_RIJEN && k < MAX_KOLOMMEN) (blad[r] ??= [])[k] = [{ t }]; else if (blad && t) m.afgekaptBlad = true; };
  for (let p = 0; p + 4 <= b.length; ) {
    const soort = u16(p), lang = u16(p + 2), d = p + 4; if (d + lang > b.length) break;
    if (soort === 0x2f) throw new Error(DICHT); else if (soort === 0x809) { if (begonnen++) bladen.push((blad = [])); } else if (soort === 0x0a) blad = null; else if (soort === 0x85) namen.push(letters(b, d + 8, b[d + 6], b[d + 7] & 1));
    else if (soort === 0xfc) { const st = [[d + 8, d + lang]]; for (let q = d + lang; q + 4 <= b.length && u16(q) === 0x3c; q += 4 + u16(q + 2)) st.push([q + 4, Math.min(b.length, q + 4 + u16(q + 2))]); gedeeld(b, v, st, v.getUint32(d + 4, true), teksten); }
    else if (blad && lang >= 6) {
      const r = u16(d), k = u16(d + 2);
      if (soort === 0xfd) cel(r, k, teksten[v.getUint32(d + 6, true)]); else if (soort === 0x203) cel(r, k, getal(v.getFloat64(d + 6, true))); else if (soort === 0x27e) cel(r, k, rk(d + 6)); else if (soort === 0xbd) for (let o = d + 4, i = k; o + 6 <= d + lang - 2; o += 6) cel(r, i++, rk(o + 2));
      else if (soort === 0x204) cel(r, k, letters(b, d + 9, u16(d + 6), b[d + 8] & 1)); else if (soort === 0x205) cel(r, k, b[d + 7] ? "#" : b[d + 6] ? "WAAR" : "ONWAAR");
      else if (soort === 0x06) { if (u16(d + 12) !== 0xffff) cel(r, k, getal(v.getFloat64(d + 6, true))); else if (b[d + 6] === 0) wacht = [r, k]; else if (b[d + 6] === 1) cel(r, k, b[d + 8] ? "WAAR" : "ONWAAR"); }
      else if (soort === 0x207 && wacht) { cel(...wacht, letters(b, d + 3, u16(d), b[d + 2] & 1)); wacht = null; }
    }
    p = d + lang;
  }
  bladen.forEach((x, i) => { if (!x.length) return; if (bladen.length > 1) m.erbij("sectie", namen[i] ?? `Blad ${i + 1}`); m.tabel(Array.from(x, (r) => Array.from(r ?? [], (c) => c ?? []))); }); if (m.afgekaptBlad) m.afgekapt = true;
}
/** De lijst met teksten van Excel. Een tekst kan doorlopen in het volgende stuk; daar staat dan opnieuw of hij breed is. */
function gedeeld(b, v, stukken, aantal, uit) {
  let s = 0, p = stukken[0][0]; const verder = () => { if (++s >= stukken.length) return false; p = stukken[s][0]; return true; };
  while (uit.length < Math.min(aantal, 1_000_000)) {
    while (p >= stukken[s][1]) if (!verder()) return; if (p + 3 > stukken[s][1]) return;
    let over = v.getUint16(p, true), t = "", weg = 0; const opt = b[p + 2]; let breed = opt & 1; p += 3; if (opt & 8) { weg += v.getUint16(p, true) * 4; p += 2; } if (opt & 4) { weg += v.getUint32(p, true); p += 4; }
    while (over > 0) { if (p >= stukken[s][1]) { if (!verder()) break; if (p >= stukken[s][1]) continue; breed = b[p++] & 1; } const n = Math.min(over, breed ? (stukken[s][1] - p) >> 1 : stukken[s][1] - p); if (n <= 0) { p = stukken[s][1]; continue; } t += letters(b, p, n, breed); p += breed ? n * 2 : n; over -= n; }
    uit.push(t); while (weg > 0) { const n = Math.min(weg, stukken[s][1] - p); p += n; weg -= n; if (weg > 0 && !verder()) return; }
  }
}

/** Tekst van een dia staat in de lijst met dia's, en die van losse tekstvakken in de dia zelf. Per dia horen die bij elkaar. */
function ppt(f, m) {
  if (f.heeft("EncryptedSummary")) throw new Error(DICHT);
  const b = f.stroom("PowerPoint Document"), v = kijk(b), lijst = [], dias = []; let doel = null, titel = false, tekens = 0;
  const zeg = (t) => { t = t.replace(/[\r\x0b]/g, "\n").trim(); tekens += t.length; if (t && t !== "*") doel.push([titel, t]); };
  const loop = (van, tot, diep, inLijst) => {
    for (let p = van; p + 8 <= tot && tekens < MAX_TEKENS; ) {
      const kop = v.getUint16(p, true), soort = v.getUint16(p + 2, true), in_ = p + 8, eind = Math.min(tot, in_ + v.getUint32(p + 4, true));
      if ((kop & 15) === 15) {
        // Het model van de dia's (0x3f8) en de notities (0x3f0) horen er niet bij; van de lijsten alleen die met dia's.
        if (diep < 16 && soort !== 0x3f8 && soort !== 0x3f0 && (soort !== 0xff0 || kop >> 4 === 0)) { const was = doel; if (soort === 0x3ee) { dias.push((doel = [])); titel = false; } loop(in_, eind, diep + 1, inLijst || soort === 0xff0); doel = was; }
      } else if (soort === 0x3f3 && inLijst) { lijst.push((doel = [])); titel = false; }
      else if (doel && eind > in_) { if (soort === 0xf9f && eind - in_ >= 4) titel = [0, 6].includes(v.getInt32(in_, true)); else if (soort === 0xfa0) zeg(letters(b, in_, (eind - in_) >> 1, true)); else if (soort === 0xfa8) zeg(letters(b, in_, eind - in_, false)); }
      p = Math.max(eind, in_);
    }
  };
  loop(0, b.length, 0, false);
  for (let i = 0; i < Math.max(lijst.length, dias.length); i++) { m.erbij("sectie", `Dia ${i + 1}`); for (const [kop, t] of [...(lijst[i] ?? []), ...(dias[i] ?? [])]) m.erbij(kop ? "kop" : "alinea", t, kop ? 2 : 0); }
}
