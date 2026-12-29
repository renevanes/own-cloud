/**
 * Bladzijden van pdf's samenvoegen, weghalen, draaien en verplaatsen, zonder ze opnieuw te tekenen: er gaat geen kwaliteit verloren.
 * Rekent alleen, zonder scherm (het scherm is web/uitbreidingen/pdf.js). Alles gebeurt op het toestel.
 *
 * Een blad is { bron, n, draai }: het nummer van de bron, de bladzijde daarin (vanaf 0) en hoeveel kwartslagen erbij.
 */
let lib;
const laad = async () => (lib ??= await import("/pdf/pdf-lib.min.mjs"));

export async function open(bytes) {
  const { PDFDocument, EncryptedPDFError } = await laad();
  try { const doc = await PDFDocument.load(bytes, { updateMetadata: false }); doc.getPages(); return doc; }
  catch (e) {
    if (e instanceof EncryptedPDFError || /encrypted|password/i.test(e?.message ?? "")) throw new Error("Deze pdf is beveiligd met een wachtwoord en kan hier niet worden gewijzigd.");
    throw new Error("Deze pdf is beschadigd of kan hier niet worden gelezen.");
  }
}

/** Staat er een digitale handtekening in? Die klopt na elke wijziging niet meer. */
export function getekend(doc) {
  const vorm = doc.catalog.lookup(lib.PDFName.of("AcroForm"));
  const vlag = vorm instanceof lib.PDFDict ? vorm.lookup(lib.PDFName.of("SigFlags")) : null;
  return vlag instanceof lib.PDFNumber && (vlag.asNumber() & 1) === 1;
}

/** Een foto als pdf van één bladzijde: A4 met een rand, staand of liggend zoals de foto; of `vol`: de bladzijde is precies de foto. `jpeg` gaat er ongewijzigd in. */
export async function vanFoto({ jpeg, breed, hoog, vol = false }) {
  if (vol) { const k = 841.89 / Math.max(breed, hoog); return vanBeeld({ jpeg, breed: breed * k, hoog: hoog * k }); }
  const { PDFDocument } = await laad(), doc = await PDFDocument.create(), beeld = await doc.embedJpg(jpeg);
  const [b, h] = breed > hoog ? [841.89, 595.28] : [595.28, 841.89], rand = 28, k = Math.min((b - 2 * rand) / breed, (h - 2 * rand) / hoog);
  doc.addPage([b, h]).drawImage(beeld, { x: (b - breed * k) / 2, y: (h - hoog * k) / 2, width: breed * k, height: hoog * k });
  return doc.save();
}

/** Een bladzijde die alleen uit een plaatje bestaat, in punten. Voor zwart maken: wat eronder stond is er dan echt niet meer. */
export async function vanBeeld({ jpeg, breed, hoog }) {
  const { PDFDocument } = await laad(), doc = await PDFDocument.create();
  doc.addPage([breed, hoog]).drawImage(await doc.embedJpg(jpeg), { x: 0, y: 0, width: breed, height: hoog });
  return doc.save();
}

/** Wat een bladzijde van een hogere map in de pdf erft, zet je erbij: anders raakt hij het kwijt als hij verhuist. */
function zelfstandig(blad) {
  for (const naam of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
    const sleutel = lib.PDFName.of(naam); if (blad.node.get(sleutel)) continue;
    const w = blad.node.getInheritableAttribute(sleutel); if (w) blad.node.set(sleutel, w);
  }
}

/** Verwijzingen naar andere bladzijden weg. Zonder dit komt een weggehaalde bladzijde ongezien toch mee in het nieuwe bestand. */
function losmaken(doc) {
  const { PDFName, PDFDict, PDFArray } = lib, naam = (s) => PDFName.of(s);
  if (doc.catalog.lookup(naam("AcroForm")) instanceof PDFDict) { try { doc.getForm().flatten(); } catch { /* een kapot formulier: de velden gaan hieronder weg */ } }
  for (const blad of doc.getPages()) {
    for (const s of ["B", "StructParents", "PieceInfo", "AA"]) blad.node.delete(naam(s));
    const lijst = blad.node.lookup(naam("Annots")); if (!(lijst instanceof PDFArray)) continue;
    const blijft = doc.context.obj([]);
    for (let i = 0; i < lijst.size(); i++) {
      const a = lijst.lookup(i); if (!(a instanceof PDFDict) || a.lookup(naam("Subtype")) === naam("Widget")) continue;
      for (const s of ["P", "Parent", "Popup", "IRT", "Dest", "AA", "StructParent"]) a.delete(naam(s));
      const actie = a.lookup(naam("A")); if (actie instanceof PDFDict) { actie.delete(naam("Next")); if (actie.lookup(naam("S")) !== naam("URI")) a.delete(naam("A")); }
      if (a.lookup(naam("Subtype")) === naam("Link") && !a.get(naam("A"))) continue; // wees naar een bladzijde
      blijft.push(lijst.get(i));
    }
    blad.node.set(naam("Annots"), blijft);
  }
}

const draaiBij = (blad, kwart) => { if (kwart) blad.setRotation(lib.degrees((((blad.getRotation().angle + kwart * 90) % 360) + 360) % 360)); };

/**
 * Maakt de nieuwe pdf. `bronnen` zijn de bytes van elke pdf. Blijft elke bladzijde van de eerste bron erin, dan wijzigen we die pdf zelf,
 * zodat invulvelden en de inhoudsopgave blijven. Is er iets weggehaald, dan komt er een nieuw bestand met alleen wat je hield.
 * `kaal`: altijd een nieuw bestand, ook zonder de titel. Voor een pdf met iets zwart erin: in een titel of bijlage staat soms dezelfde naam.
 */
export async function maak(bronnen, bladen, { kaal = false } = {}) {
  const { PDFDocument, PDFName, PDFNumber } = await laad();
  if (!bladen.length) throw new Error("Er moet minstens één bladzijde overblijven.");
  const nodig = [...new Set(bladen.map((b) => b.bron))], docs = new Map();
  for (const i of nodig) docs.set(i, await open(bronnen[i]));
  const eerste = docs.get(0), mijn = bladen.filter((b) => b.bron === 0).map((b) => b.n);
  const heel = !kaal && !!eerste && mijn.length === eerste.getPageCount() && new Set(mijn).size === mijn.length;
  const uit = heel ? eerste : await PDFDocument.create(), kopie = new Map();
  if (!heel && !kaal && eerste) { const t = eerste.getTitle(); if (t) uit.setTitle(t); }
  for (const i of nodig) {
    if (heel && i === 0) continue;
    const doc = docs.get(i), van = bladen.filter((b) => b.bron === i); losmaken(doc);
    const nieuw = await uit.copyPages(doc, van.map((b) => b.n)); van.forEach((b, k) => kopie.set(b, nieuw[k]));
  }
  if (!heel) { for (const b of bladen) { const p = uit.addPage(kopie.get(b)); draaiBij(p, b.draai); } return uit.save(); }
  const oud = eerste.getPages(), alle = bladen.map((b) => kopie.get(b) ?? oud[b.n]), wortel = uit.catalog.get(PDFName.of("Pages")), boom = uit.catalog.Pages();
  oud.forEach(zelfstandig); for (const s of ["Resources", "MediaBox", "CropBox", "Rotate"]) boom.delete(PDFName.of(s));
  alle.forEach((p, i) => { p.node.set(PDFName.of("Parent"), wortel); draaiBij(p, bladen[i].draai); });
  boom.set(PDFName.of("Kids"), uit.context.obj(alle.map((p) => p.ref))); boom.set(PDFName.of("Count"), PDFNumber.of(alle.length));
  return uit.save({ updateFieldAppearances: false });
}

/** Leest "1-3, 4-6" als losse delen, elk een lijst bladzijden (vanaf 0). Leeg = elke bladzijde apart. Geeft null als het niet klopt. */
export function delen(tekst, aantal) {
  if (!tekst.trim()) return Array.from({ length: aantal }, (_, i) => [i]);
  const uit = tekst.split(/[,;]+/).filter((t) => t.trim()).map((t) => bereik(t.replace(/\s*-\s*/g, "-").trim(), aantal)); return uit.length && uit.every(Boolean) ? uit : null;
}

/** Leest "1-3, 5, 8-" als bladzijden (vanaf 0). Geeft null als het niet klopt. */
export function bereik(tekst, aantal) {
  const uit = new Set();
  for (const deel of tekst.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)(-(\d*))?$/.exec(deel); if (!m) return null;
    const van = Number(m[1]), tot = !m[2] ? van : m[3] ? Number(m[3]) : aantal;
    if (van < 1 || tot > aantal || van > tot) return null;
    for (let i = van; i <= tot; i++) uit.add(i - 1);
  }
  return uit.size ? [...uit].sort((a, b) => a - b) : null;
}

/** De stand van een JPEG (EXIF): 1 is rechtop. Anders draaien we de foto eerst, want een pdf kent die stand niet. */
export function jpegStand(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 0;
  let stand = 1;
  for (let p = 2; p + 4 <= v.byteLength; ) {
    const merk = v.getUint16(p), lang = v.getUint16(p + 2); if ((merk & 0xff00) !== 0xff00) return 0;
    if (merk >= 0xffc0 && merk <= 0xffc2) return p + 10 <= v.byteLength && v.getUint8(p + 9) === 4 ? 0 : stand; // vier kleuren: opnieuw tekenen
    if (merk === 0xffe1 && p + 20 <= v.byteLength && v.getUint32(p + 4) === 0x45786966) {
      const t = p + 10, klein = v.getUint16(t) === 0x4949, ifd = t + v.getUint32(t + 4, klein);
      if (ifd + 2 <= v.byteLength) for (let i = 0, n = v.getUint16(ifd, klein); i < n && ifd + 14 + i * 12 <= v.byteLength; i++) if (v.getUint16(ifd + 2 + i * 12, klein) === 0x112) stand = v.getUint16(ifd + 10 + i * 12, klein);
    }
    p += 2 + lang;
  }
  return 0;
}
