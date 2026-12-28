// taal: niet vertalen (de taal van een factuur is die van de klant)
/**
 * Een kleine pdf-schrijver: tekst, lijnen, vlakken en één afbeelding, op A4. Het lettertype zit in het bestand zelf, zodat de factuur er
 * overal en over tien jaar nog hetzelfde uitziet, ook met een naam als Łukasz. Maten in punten, vanaf de linkerbovenhoek.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const A4 = { b: 595.28, h: 841.89 };
export type Dikte = "gewoon" | "vet";
const MAP = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../web/pdf");

interface Letter { bytes: Buffer; gid: Map<number, number>; breed: number[]; em: number; kader: number[]; op: number; neer: number }
/** Uit een TrueType-bestand: welk teken hoort bij welke vorm, en hoe breed is die. */
export function leesLetter(bytes: Buffer): Letter {
  const t = new Map<string, number>(); for (let i = 0; i < bytes.readUInt16BE(4); i++) { const p = 12 + i * 16; t.set(bytes.toString("latin1", p, p + 4), bytes.readUInt32BE(p + 8)); }
  const head = t.get("head")!, hhea = t.get("hhea")!, hmtx = t.get("hmtx")!, cmap = t.get("cmap")!, n = bytes.readUInt16BE(t.get("maxp")! + 4), maten = bytes.readUInt16BE(hhea + 34);
  const gid = new Map<number, number>();
  for (let i = 0; i < bytes.readUInt16BE(cmap + 2); i++) {
    const s = cmap + bytes.readUInt32BE(cmap + 8 + i * 8); if (bytes.readUInt16BE(s) !== 4) continue;
    const x2 = bytes.readUInt16BE(s + 6);
    for (let k = 0; k < x2; k += 2) {
      const eind = bytes.readUInt16BE(s + 14 + k), begin = bytes.readUInt16BE(s + 16 + x2 + k), delta = bytes.readInt16BE(s + 16 + 2 * x2 + k), plek = s + 16 + 3 * x2 + k, sprong = bytes.readUInt16BE(plek);
      for (let c = begin; c <= eind && c !== 0xffff; c++) { const g = sprong ? bytes.readUInt16BE(plek + sprong + 2 * (c - begin)) : c; if (g || !sprong) gid.set(c, (g + delta) & 0xffff); }
    }
    break;
  }
  return { bytes, gid, breed: Array.from({ length: n }, (_, g) => bytes.readUInt16BE(hmtx + 4 * Math.min(g, maten - 1))), em: bytes.readUInt16BE(head + 18), kader: [36, 38, 40, 42].map((o) => bytes.readInt16BE(head + o)), op: bytes.readInt16BE(hhea + 4), neer: bytes.readInt16BE(hhea + 6) };
}
let letters: Record<Dikte, Letter> | undefined;
const letter = (d: Dikte) => (letters ??= { gewoon: leesLetter(fs.readFileSync(path.join(MAP, "geist-regular.ttf"))), vet: leesLetter(fs.readFileSync(path.join(MAP, "geist-semibold.ttf"))) })[d];

/** Tekens die het lettertype niet kent: zonder accent als dat kan, anders een vraagteken. */
const tekens = (l: Letter, s: string): [number, number][] => [...s.normalize("NFC").replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, " ")].map((c) => {
  for (const x of [c, c.normalize("NFD")[0], "?"]) { const g = l.gid.get(x.codePointAt(0)!); if (g) return [g, x.codePointAt(0)!]; }
  return [0, 63];
});
const n2 = (n: number) => String(Math.round(n * 100) / 100), kleur = (hex: string) => [1, 3, 5].map((i) => n2(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ");

export class Pdf {
  private bladen: string[][] = [];
  private gebruikt: Record<Dikte, Map<number, number>> = { gewoon: new Map(), vet: new Map() };
  constructor(private o: { titel: string; maker: string; taal: string; beeld?: { jpeg: Buffer; breed: number; hoog: number } }) {}
  blad() { this.bladen.push([]); return this.bladen.length; }
  get aantal() { return this.bladen.length; }
  breedte(s: string, maat: number, dikte: Dikte = "gewoon") { const l = letter(dikte); return tekens(l, s).reduce((n, [g]) => n + l.breed[g], 0) * maat / l.em; }
  /** y is de grondlijn. `rechts`: de tekst eindigt op x. */
  tekst(s: string, x: number, y: number, o: { maat?: number; dikte?: Dikte; kleur?: string; rechts?: boolean; blad?: number } = {}) {
    const { maat = 9.5, dikte = "gewoon" } = o, t = tekens(letter(dikte), s); if (!t.length) return;
    for (const [g, c] of t) this.gebruikt[dikte].set(g, c);
    this.op(o.blad, `BT ${kleur(o.kleur ?? "#1c1f23")} rg /${dikte === "vet" ? "V" : "G"} ${maat} Tf ${n2(o.rechts ? x - this.breedte(s, maat, dikte) : x)} ${n2(A4.h - y)} Td <${t.map(([g]) => g.toString(16).padStart(4, "0")).join("")}> Tj ET`);
  }
  vlak(x: number, y: number, b: number, h: number, k: string) { this.op(undefined, `${kleur(k)} rg ${n2(x)} ${n2(A4.h - y - h)} ${n2(b)} ${n2(h)} re f`); }
  /** Getekende lijnen, zoals een handtekening: per lijn [x, y, x, y, …], vloeiend door de punten. x en y zijn de linkerbovenhoek, `k` de schaal. */
  lijnen(l: number[][], x: number, y: number, k: number, dik = 1.3, inkt = "#14213d") {
    const p = (a: number, b: number) => `${n2(x + a * k)} ${n2(A4.h - y - b * k)}`;
    this.op(undefined, `q ${kleur(inkt)} RG ${n2(dik)} w 1 J 1 j ${l.map((s) => {
      let uit = `${p(s[0], s[1])} m `, nu = [s[0], s[1]];
      for (let i = 2; i < s.length; i += 2) {
        // Een bocht door de punten heen: van midden naar midden, met het punt zelf als trekker.
        const [a, b] = [s[i], s[i + 1]], eind = i + 2 >= s.length ? [a, b] : [(a + s[i + 2]) / 2, (b + s[i + 3]) / 2], c1 = [nu[0] + (a - nu[0]) * 2 / 3, nu[1] + (b - nu[1]) * 2 / 3], c2 = [eind[0] + (a - eind[0]) * 2 / 3, eind[1] + (b - eind[1]) * 2 / 3];
        uit += `${p(c1[0], c1[1])} ${p(c2[0], c2[1])} ${p(eind[0], eind[1])} c `; nu = eind;
      }
      return s.length < 4 ? `${uit}${p(s[0], s[1])} l S` : `${uit}S`;
    }).join(" ")} Q`);
  }
  /** Zwarte blokjes van een QR-code, in één keer getekend zodat er geen naden tussen zitten. */
  blokjes(x: number, y: number, maat: number, n: number, aan: (rij: number, kolom: number) => boolean) {
    const s = maat / n, uit: string[] = [];
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) { if (!aan(r, k)) continue; let e = k; while (e < n && aan(r, e)) e++; uit.push(`${(x + k * s).toFixed(3)} ${(A4.h - y - (r + 1) * s).toFixed(3)} ${((e - k) * s).toFixed(3)} ${s.toFixed(3)} re`); k = e; }
    this.op(undefined, `0 0 0 rg ${uit.join(" ")} f`);
  }
  beeld(x: number, y: number, b: number, h: number) { this.op(undefined, `q ${n2(b)} 0 0 ${n2(h)} ${n2(x)} ${n2(A4.h - y - h)} cm /B Do Q`); }
  /** Tekst in regels die passen; een woord dat zelf te lang is, wordt afgebroken. */
  regels(s: string, breed: number, maat = 9.5, dikte: Dikte = "gewoon"): string[] {
    return s.split(/\r?\n/).flatMap((deel) => {
      const uit: string[] = []; let nu = "";
      for (let w of deel.split(/ +/)) {
        if (nu && this.breedte(`${nu} ${w}`, maat, dikte) <= breed) { nu += ` ${w}`; continue; }
        if (nu) uit.push(nu);
        while (this.breedte(w, maat, dikte) > breed && w.length > 1) { let n = w.length - 1; while (n > 1 && this.breedte(w.slice(0, n), maat, dikte) > breed) n--; uit.push(w.slice(0, n)); w = w.slice(n); }
        nu = w;
      }
      return [...uit, nu];
    });
  }
  private op(blad: number | undefined, s: string) { this.bladen[(blad ?? this.bladen.length) - 1].push(s); }

  klaar(): Buffer {
    const delen: Buffer[] = [], plek: number[] = []; let at = 0;
    const schrijf = (d: string | Buffer) => { const b = typeof d === "string" ? Buffer.from(d, "latin1") : d; delen.push(b); at += b.length; };
    const ding = (n: number, s: string) => { plek[n] = at; schrijf(`${n} 0 obj\n${s}\nendobj\n`); };
    const stroom = (n: number, kop: string, b: Buffer, pak = true) => { const d = pak ? zlib.deflateSync(b) : b; plek[n] = at; schrijf(`${n} 0 obj\n<< ${kop}${pak ? " /Filter /FlateDecode" : ""} /Length ${d.length} >>\nstream\n`); schrijf(d); schrijf("\nendstream\nendobj\n"); };
    const hex = (s: string) => `<feff${Buffer.from(s, "utf16le").swap16().toString("hex")}>`, { beeld } = this.o;
    schrijf("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
    ding(1, `<< /Type /Catalog /Pages 2 0 R /Lang (${this.o.taal}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
    const eerste = 15;
    ding(2, `<< /Type /Pages /Count ${this.bladen.length} /Kids [${this.bladen.map((_, i) => `${eerste + i * 2} 0 R`).join(" ")}] >>`);
    ding(3, `<< /Title ${hex(this.o.titel)} /Author ${hex(this.o.maker)} /Producer (Eigen Cloud) >>`);
    (["gewoon", "vet"] as const).forEach((d, i) => {
      const l = letter(d), n = 4 + i * 5, naam = d === "vet" ? "Geist-SemiBold" : "Geist-Regular", s = (v: number) => Math.round(v * 1000 / l.em), g = [...this.gebruikt[d]].sort((a, b) => a[0] - b[0]);
      ding(n, `<< /Type /Font /Subtype /Type0 /BaseFont /${naam} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 4} 0 R >>`);
      ding(n + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${naam} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${n + 2} 0 R /DW 500 /W [${g.map(([x]) => `${x} [${s(l.breed[x])}]`).join(" ")}] >>`);
      ding(n + 2, `<< /Type /FontDescriptor /FontName /${naam} /Flags 32 /FontBBox [${l.kader.map(s).join(" ")}] /ItalicAngle 0 /Ascent ${s(l.op)} /Descent ${s(l.neer)} /CapHeight 710 /StemV ${d === "vet" ? 120 : 80} /FontFile2 ${n + 3} 0 R >>`);
      stroom(n + 3, `/Length1 ${l.bytes.length}`, l.bytes);
      const blok: string[] = []; for (let k = 0; k < g.length; k += 100) { const p = g.slice(k, k + 100); blok.push(`${p.length} beginbfchar\n${p.map(([x, c]) => `<${x.toString(16).padStart(4, "0")}> <${Buffer.from(String.fromCodePoint(c), "utf16le").swap16().toString("hex")}>`).join("\n")}\nendbfchar`); }
      stroom(n + 4, "", Buffer.from(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blok.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
    });
    if (beeld) stroom(14, `/Type /XObject /Subtype /Image /Width ${beeld.breed} /Height ${beeld.hoog} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, beeld.jpeg, false); else ding(14, "null");
    this.bladen.forEach((b, i) => {
      const n = eerste + i * 2;
      ding(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.b} ${A4.h}] /Resources << /Font << /G 4 0 R /V 9 0 R >>${beeld ? " /XObject << /B 14 0 R >>" : ""} >> /Contents ${n + 1} 0 R >>`);
      stroom(n + 1, "", Buffer.from(b.join("\n"), "latin1"));
    });
    const xref = at;
    schrijf(`xref\n0 ${plek.length}\n0000000000 65535 f \n${plek.slice(1).map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${plek.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return Buffer.concat(delen);
  }
}
