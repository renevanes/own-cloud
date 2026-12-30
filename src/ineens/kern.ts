// taal: niet vertalen (alleen vragen aan de database en kenmerken van bestanden, geen tekst voor mensen)
/**
 * Is een bestand nog te lezen? Gijzelsoftware zet over elk bestand onleesbare tekens heen, of maakt er een onleesbare kopie naast met een extra stukje achter
 * de naam. Aan het begin van een bestand zie je dat: een pdf begint met %PDF, een foto met een vast teken, en tekst is geen willekeurige reeks bytes.
 *
 * Alleen rekenen, zonder database, zodat het los te proberen is. Liever één te weinig dan een gewoon bestand aanwijzen: we kijken alleen naar soorten
 * waarvan het begin vaststaat, en alleen als de rest er ook uitziet als willekeurige tekens.
 */
const met = (...tekens: (string | number[])[]) => (b: Buffer) => tekens.some((t) => b.subarray(0, t.length).equals(typeof t === "string" ? Buffer.from(t, "latin1") : Buffer.from(t)));
const ZIP = met("PK"), OUD = met([0xd0, 0xcf, 0x11, 0xe0]), RIFF = met("RIFF"), TIFF = met("II", "MM");
const FILM = (b: Buffer) => /^(ftyp|moov|mdat|wide|free|skip|pnot|styp)$/.test(b.toString("latin1", 4, 8));
/** Tekst heeft nooit een nulteken, behalve in UTF-16; dat begint met een vast teken. */
const TEKST = (b: Buffer) => !b.includes(0) || met([0xff, 0xfe], [0xfe, 0xff])(b);
const BEGIN: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => b.subarray(0, 1024).includes("%PDF"), ps: met("%!"), rtf: met("{\\rtf"),
  jpg: met([0xff, 0xd8]), png: met([0x89, 0x50, 0x4e, 0x47]), gif: met("GIF8"), bmp: met("BM"), webp: RIFF, tif: TIFF, dng: TIFF, nef: TIFF, psd: met("8BPS"), heic: FILM, avif: FILM,
  mp4: FILM, mkv: met([0x1a, 0x45, 0xdf, 0xa3]), avi: RIFF, wav: RIFF, flac: met("fLaC", "ID3"), ogg: met("OggS"), mp3: (b) => met("ID3")(b) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || b[0] === 0,
  zip: ZIP, "7z": met("7z"), rar: met("Rar!"), gz: met([0x1f, 0x8b]), sqlite: met("SQLite format 3"),
  // Een oude Office-naam met een nieuwe inhoud, of andersom, komt voor en is gewoon te openen.
  doc: (b) => OUD(b) || ZIP(b) || TEKST(b), txt: TEKST,
};
const ZELFDE: Record<string, string[]> = {
  jpg: ["jpeg", "jpe"], tif: ["tiff", "cr2", "arw"], heic: ["heif"], mp4: ["mov", "m4v", "m4a", "3gp"], mkv: ["webm"], ogg: ["oga", "opus", "ogv"], zip: ["epub", "odt", "ods", "odp", "odg", "jar", "kmz", "sketch", "pages", "numbers", "key"], gz: ["tgz"], sqlite: ["db", "sqlite3"],
  doc: ["docx", "xls", "xlsx", "ppt", "pptx", "dot", "dotx", "msg"], txt: ["md", "csv", "json", "xml", "html", "htm", "css", "js", "py", "yml", "yaml", "ini", "log", "svg", "ics", "vcf", "eml", "tex", "sql", "sh"],
};
for (const [van, ook] of Object.entries(ZELFDE)) for (const o of ook) BEGIN[o] = BEGIN[van];

const soortVan = (naam: string) => { const i = naam.lastIndexOf("."); return i > 0 ? naam.slice(i + 1).toLowerCase() : ""; };
/** Zoveel lezen we van het begin; onder `MINST` is er te weinig om iets te zeggen. */
export const KOP = 4096, MINST = 512;
/** Hoe willekeurig de bytes zijn, van 0 tot 8. Tekst zit rond de 4,5; versleuteld bij 4 kB op 7,95 en bij 512 bytes op 7,6. */
export function wanorde(b: Buffer): number {
  const n = new Uint32Array(256); for (const x of b) n[x]++;
  let uit = 0; for (const x of n) if (x) uit -= (x / b.length) * Math.log2(x / b.length);
  return uit;
}
const willekeurig = (b: Buffer) => b.length >= MINST && wanorde(b) > 7.3;

/** Het heet een pdf, foto of document (ook als daar nog iets achter staat, zoals `foto.jpg.xyz`), maar dit begin is dat niet: alleen willekeurige tekens. */
export function onleesbaar(naam: string, kop: Buffer): boolean {
  return pastNiet(naam, kop) && willekeurig(kop);
}
/** Ruimer, voor het terugzetten: dit begin hoort niet bij de naam, ook als het leeg of met nullen gevuld is. */
export function pastNiet(naam: string, kop: Buffer): boolean {
  const soort = soortVan(kernNaam(naam) ?? naam);
  return Object.hasOwn(BEGIN, soort) && (!kop.length || !BEGIN[soort](kop));
}
/** De naam zonder het stukje erachter, als daar weer een soort in zit: `foto.jpg.xyz` wordt `foto.jpg`. */
export function kernNaam(naam: string): string | null {
  const i = naam.lastIndexOf("."), kern = i > 0 ? naam.slice(0, i) : "";
  return Object.hasOwn(BEGIN, soortVan(kern)) && !Object.hasOwn(BEGIN, soortVan(naam)) ? kern : null;
}
/** Een onleesbare kopie naast het echte bestand: `foto.jpg.xyz` met willekeurige tekens. */
export const naastElkaar = (naam: string, kop: Buffer) => kernNaam(naam) !== null && willekeurig(kop) && !Object.values(BEGIN).some((past) => past !== TEKST && past !== BEGIN.doc && past !== BEGIN.mp3 && past(kop));
