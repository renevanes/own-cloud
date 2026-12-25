/**
 * Van tekst een pdf maken: koppen, alinea's, opsommingen en tabellen op A4. De blokken komen uit shared/leesdoc.js. Rekent alleen, zonder scherm.
 *
 * De gewone letter in een pdf kent alleen West-Europese tekens. `plaatje(woord, maat, { b, i })` maakt van een ander woord een plaatje
 * ({ png, breed }, zo hoog als een regel); zonder die functie komt er een vraagteken te staan.
 */
import { kanTekst, REGEL } from "./pdfschrijven.js";
import { leesDocument } from "./leesdoc.js";

export const NAAR_PDF = /\.(txt|md|csv|log|docx?|docm|dot|rtf|od[tsp]|ot[tsp]|xls|xlt|ppt|pps|pptx|ppsx|eml|msg|html?)$/i;
const A4 = [595.28, 841.89], RAND = 56, MAAT = 11, KOP = [20, 16, 14, 12, 11, 11], MAX_BLADEN = 500;

/** De blokken van een bestand; gewone tekst wordt een alinea per regel. */
export async function naarBlokken(bytes, naam) {
  if (!/\.(txt|md|csv|log)$/i.test(naam)) return (await leesDocument(bytes, naam, { beelden: true })).blokken;
  let tekst; try { tekst = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { tekst = new TextDecoder("windows-1252").decode(bytes); }
  return tekst.split(/\r\n?|\n/).map((t) => ({ soort: "regel", niveau: 0, stukken: t ? [{ t }] : [] }));
}

export async function vanBlokken(blokken, { plaatje, titel } = {}) {
  const { PDFDocument, StandardFonts, rgb } = await import("/pdf/pdf-lib.min.mjs"), doc = await PDFDocument.create(), beelden = new Map(); if (titel) doc.setTitle(titel);
  const letters = {}; for (const [k, v] of Object.entries({ "": "Helvetica", b: "HelveticaBold", i: "HelveticaOblique", bi: "HelveticaBoldOblique" })) letters[k] = await doc.embedFont(StandardFonts[v]);
  let blad, y; const nieuw = () => { if (doc.getPageCount() >= MAX_BLADEN) throw new Error(`Dit wordt langer dan ${MAX_BLADEN} bladzijden. Dat kan hier niet.`); blad = doc.addPage(A4); y = A4[1] - RAND; }; nieuw();
  /** Een woord met hoe breed het wordt. */
  async function woord(t, st, maat) {
    const f = letters[`${st.b ? "b" : ""}${st.i ? "i" : ""}`];
    if (!kanTekst(t) && plaatje) {
      const s = `${maat}|${!!st.b}|${!!st.i}|${t}`; if (!beelden.has(s)) { const p = await plaatje(t, maat, st); beelden.set(s, { beeld: await doc.embedPng(p.png), breed: p.breed }); }
      return { ...beelden.get(s), st };
    }
    t = [...t].map((c) => (kanTekst(c) ? c : "?")).join(""); return { t, f, st, breed: f.widthOfTextAtSize(t, maat) };
  }
  /** De stukken in regels die passen; een woord dat langer is dan de regel knippen we. */
  async function regels(stukken, breed, maat, vet = false) {
    const uit = [[]]; let x = 0; const verder = () => { uit.push([]); x = 0; };
    for (const st of stukken) for (const deel of st.t.replace(/\t/g, "    ").split(/(\n| +)/)) {
      if (!deel) continue; if (deel === "\n") { verder(); continue; }
      const stijl = { b: st.b || vet, i: st.i, u: st.u || !!st.link, s: st.s }; let w = await woord(deel, stijl, maat);
      if (x && x + w.breed > breed) { verder(); if (!deel.trim()) continue; }
      if (w.breed > breed) { let rest = [...deel]; while (rest.length) { let n = Math.max(1, Math.min(rest.length, Math.floor(rest.length * breed / w.breed))); w = await woord(rest.slice(0, n).join(""), stijl, maat); while (n > 1 && w.breed > breed) w = await woord(rest.slice(0, --n).join(""), stijl, maat); if (x) verder(); uit.at(-1).push(w); x = w.breed; rest = rest.slice(n); if (rest.length) w = await woord(rest.join(""), stijl, maat); } continue; }
      uit.at(-1).push(w); x += w.breed;
    }
    return uit;
  }
  /** Eén regel, met de bovenkant op `boven`. */
  function zet(regel, x, boven, maat) {
    for (const w of regel) {
      const voet = boven - maat * 0.93;
      if (w.beeld) blad.drawImage(w.beeld, { x, y: boven - maat * REGEL, width: w.breed, height: maat * REGEL }); else if (w.t.trim()) blad.drawText(w.t, { x, y: voet, size: maat, font: w.f });
      for (const [k, o] of [["u", -0.12], ["s", 0.28]]) if (w.st[k]) blad.drawLine({ start: { x, y: voet + maat * o }, end: { x: x + w.breed, y: voet + maat * o }, thickness: maat / 18 }); x += w.breed;
    }
  }
  const ruimte = (h) => { if (y - h < RAND) nieuw(); };

  async function tabel(rijen) {
    const maat = 9, pad = 4, n = Math.max(...rijen.map((r) => r.length)), lang = Array.from({ length: n }, (_, k) => Math.max(3, ...rijen.map((r) => Math.min(60, Math.max(...(r[k] ?? []).map((s) => s.t).join("").split("\n").map((t) => t.length))))));
    const som = lang.reduce((a, b) => a + b, 0), totaal = Math.min(A4[0] - 2 * RAND, som * maat * 0.62 + n * 2 * pad), breed = lang.map((l) => Math.max(14, totaal * l / som)), k = Math.min(1, (A4[0] - 2 * RAND) / breed.reduce((a, b) => a + b, 0)); breed.forEach((b, i) => { breed[i] = b * k; });
    for (const r of rijen) {
      const cellen = []; for (let i = 0; i < n; i++) cellen.push(await regels(r[i] ?? [], Math.max(4, breed[i] - 2 * pad), maat));
      // Een rij die langer is dan een bladzijde gaat op de volgende verder.
      for (let van = 0, alle = Math.max(...cellen.map((c) => c.length)); van < alle; ) {
        const past = Math.floor((y - RAND - 2 * pad) / (maat * REGEL)); if (past < Math.min(alle - van, 3)) { nieuw(); continue; }
        const stuk = Math.min(past, alle - van), h = stuk * maat * REGEL + 2 * pad; let x = RAND;
        cellen.forEach((c, i) => { blad.drawRectangle({ x, y: y - h, width: breed[i], height: h, borderWidth: 0.5, borderColor: rgb(0.6, 0.6, 0.6) }); c.slice(van, van + stuk).forEach((l, j) => zet(l, x + pad, y - pad - j * maat * REGEL, maat)); x += breed[i]; }); y -= h; van += stuk;
      }
    }
    y -= MAAT;
  }

  for (const b of blokken) {
    if (b.soort === "tabel") { await tabel(b.rijen); continue; }
    if (b.soort === "bestand") b.stukken = [{ t: b.naam }];
    if (b.soort === "beeld") {
      let beeld; try { beeld = beelden.get(b.bytes) ?? (b.type === "image/png" ? await doc.embedPng(b.bytes) : b.type === "image/jpeg" ? await doc.embedJpg(b.bytes) : null); } catch { /* een kapot plaatje laten we weg */ } if (!beeld) continue; beelden.set(b.bytes, beeld);
      const k = Math.min(0.75, (A4[0] - 2 * RAND) / beeld.width, (A4[1] - 2 * RAND) / beeld.height), h = beeld.height * k; ruimte(h); blad.drawImage(beeld, { x: RAND, y: y - h, width: beeld.width * k, height: h }); y -= h + MAAT; continue;
    }
    const kop = b.soort === "kop" || b.soort === "sectie", maat = b.soort === "sectie" ? 14 : kop ? KOP[Math.min(5, b.niveau - 1)] ?? 14 : MAAT, in_ = b.soort === "punt" ? 16 * (b.niveau + 1) : 0, hoog = maat * REGEL;
    if (kop && y < A4[1] - RAND) { y -= maat * 0.6; ruimte(hoog * 3); }
    for (const [i, r] of (await regels(b.stukken, A4[0] - 2 * RAND - in_, maat, kop)).entries()) { ruimte(hoog); if (!i && in_) zet([await woord("•", {}, maat)], RAND + in_ - 11, y, maat); zet(r, RAND + in_, y, maat); y -= hoog; }
    if (b.soort !== "regel") y -= maat * 0.5;
  }
  return doc.save();
}
