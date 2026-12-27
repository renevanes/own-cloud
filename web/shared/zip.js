/**
 * Een zip lezen en weer schrijven in de browser, voor Word- en Excel-bestanden. Wat niet wijzigt, gaat er letter voor letter weer
 * in zoals het was: zo raakt er niets kwijt wat wij niet kennen.
 */
const TABEL = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABEL[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const door = async (b, stroom) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(stroom)).arrayBuffer());
/** Zoveel mag één deel uitgepakt zijn: daarboven loopt een telefoon vast. */
const MAX_DEEL = 40e6;
const KAPOT = "Dit bestand is beschadigd of heeft een wachtwoord.", TE_GROOT = "Dit bestand is te groot om hier te openen. Download het om het te openen.";
/** Uitpakken, en stoppen zodra het te groot wordt: de grootte die in de zip staat, hoeft niet te kloppen. */
async function pakUit(b) {
  const lezer = new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), stukken = []; let n = 0;
  for (let r; !(r = await lezer.read()).done; ) { n += r.value.length; if (n > MAX_DEEL) { lezer.cancel().catch(() => {}); throw new Error(TE_GROOT); } stukken.push(r.value); }
  const uit = new Uint8Array(n); let at = 0; for (const x of stukken) { uit.set(x, at); at += x.length; } return uit;
}

export class Zip {
  /** naam → { methode, crc, grootte, data (ingepakt), vlag } */
  delen = new Map();

  static lees(buffer) {
    const b = new Uint8Array(buffer), v = new DataView(b.buffer, b.byteOffset, b.byteLength), zip = new Zip(), tekst = new TextDecoder();
    let eind = b.length - 22; while (eind >= 0 && v.getUint32(eind, true) !== 0x06054b50) eind--;
    if (eind < 0) throw new Error(KAPOT);
    let at = v.getUint32(eind + 16, true);
    for (let n = v.getUint16(eind + 10, true); n > 0; n--) {
      if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw new Error(KAPOT);
      const vlag = v.getUint16(at + 8, true), methode = v.getUint16(at + 10, true), ingepakt = v.getUint32(at + 20, true), naamLang = v.getUint16(at + 28, true), begin = v.getUint32(at + 42, true);
      const naam = tekst.decode(b.subarray(at + 46, at + 46 + naamLang));
      if (vlag & 1 || ![0, 8].includes(methode) || begin + 30 > b.length) throw new Error(KAPOT);
      const data = begin + 30 + v.getUint16(begin + 26, true) + v.getUint16(begin + 28, true);
      if (data + ingepakt > b.length) throw new Error(KAPOT);
      if (!naam.endsWith("/")) zip.delen.set(naam, { methode, crc: v.getUint32(at + 16, true), grootte: v.getUint32(at + 24, true), data: b.subarray(data, data + ingepakt) });
      at += 46 + naamLang + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return zip;
  }

  heeft(naam) { return this.delen.has(naam); }
  async bytes(naam) {
    const d = this.delen.get(naam); if (!d) return null;
    if (d.grootte > MAX_DEEL) throw new Error(TE_GROOT);
    return d.methode ? pakUit(d.data) : d.data;
  }
  async tekst(naam) { const b = await this.bytes(naam); return b && new TextDecoder().decode(b); }
  async xml(naam) {
    const t = await this.tekst(naam); if (t === null) return null;
    const doc = new DOMParser().parseFromString(t, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error(KAPOT);
    return doc;
  }
  async zet(naam, inhoud) {
    if (inhoud instanceof Document) inhoud = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${new XMLSerializer().serializeToString(inhoud).replace(/^<\?xml[^>]*\?>\s*/, "")}`;
    const b = typeof inhoud === "string" ? new TextEncoder().encode(inhoud) : inhoud;
    this.delen.set(naam, { methode: 8, crc: crc32(b), grootte: b.length, data: await door(b, new CompressionStream("deflate-raw")) });
  }
  weg(naam) { this.delen.delete(naam); }

  blob(type) {
    const uit = [], lijst = [], enc = new TextEncoder(); let at = 0;
    for (const [naam, d] of this.delen) {
      const n = enc.encode(naam), kop = new DataView(new ArrayBuffer(30)), rij = new DataView(new ArrayBuffer(46));
      kop.setUint32(0, 0x04034b50, true); rij.setUint32(0, 0x02014b50, true); rij.setUint16(4, 20, true); rij.setUint32(42, at, true);
      for (const [dv, o] of [[kop, 4], [rij, 6]]) {
        dv.setUint16(o, 20, true); dv.setUint16(o + 2, 0x0800, true); dv.setUint16(o + 4, d.methode, true); dv.setUint32(o + 6, 0x00210000, true); // 1 januari 1980: Office kijkt er niet naar
        dv.setUint32(o + 10, d.crc, true); dv.setUint32(o + 14, d.data.length, true); dv.setUint32(o + 18, d.grootte, true); dv.setUint16(o + 22, n.length, true);
      }
      uit.push(kop.buffer, n, d.data); lijst.push(rij.buffer, n); at += 30 + n.length + d.data.length;
    }
    const eind = new DataView(new ArrayBuffer(22)), lang = lijst.reduce((s, x) => s + x.byteLength, 0);
    eind.setUint32(0, 0x06054b50, true); eind.setUint16(8, this.delen.size, true); eind.setUint16(10, this.delen.size, true); eind.setUint32(12, lang, true); eind.setUint32(16, at, true);
    return new Blob([...uit, ...lijst, eind.buffer], { type });
  }
}
