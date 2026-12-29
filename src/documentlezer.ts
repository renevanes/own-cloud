/**
 * Leest de tekst uit één document: Word, Excel, PowerPoint, OpenDocument, rtf, een bewaarde mail, een webpagina en gewone tekst. Zonder database
 * of internet, zodat het in een eigen draad kan (documentdraad.ts): een bestand van een ander kan zo gemaakt zijn dat het lezen nooit klaar is.
 */
import fs from "node:fs";
import yauzl from "yauzl";
import { KIJKT_IN, telVerborgen } from "./lekken/verborgen.js";

const GEWOON = ["txt", "md", "csv", "tsv", "log", "json", "xml", "yml", "yaml", "ini", "srt"], WEB = ["html", "htm"];
const INGEPAKT: Record<string, RegExp> = {
  docx: /^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/, xlsx: /^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/, pptx: /^ppt\/(slides|notesSlides)\/\w+\.xml$/,
  odt: /^content\.xml$/, ods: /^content\.xml$/, odp: /^content\.xml$/,
};
/** Leest dezelfde code als het scherm van Bestanden (web/shared/leesdoc.js). */
const OUD = ["doc", "rtf", "xls", "ppt", "eml", "msg"], MAX_OUD = 20 * 1024 ** 2;
export const LEEST = [...OUD, ...GEWOON, ...WEB, ...Object.keys(INGEPAKT)], MAX_LEZEN = 8 * 1024 ** 2;

const LETTER: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const teken = (n: number) => (n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : " ");
const ontcijfer = (s: string) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,6}));/gi, (h, hex, dec, naam) => (hex ? teken(parseInt(hex, 16)) : dec ? teken(Number(dec)) : LETTER[naam.toLowerCase()] ?? h));
const REGEL = /^(?:\/(?:w:p|a:p|text:p|text:h|si|row|table:table-row|p|div|li|tr|h\d)|w:br|br)$/, SPATIE = /^(?:w:tab|text:tab|text:s|\/(?:td|th|c|v|table:table-cell))$/;
/** Elke alinea, cel en rij op een eigen regel; de rest van de opmaak weg. Leest stuk voor stuk en neemt alleen de tekst over. */
function zonderXml(s: string): string {
  const uit: string[] = []; let dicht = "";
  for (const [heel, tag] of s.matchAll(/<!--[\s\S]*?(?:-->|$)|<(\/?[a-z][\w:.-]*)(?![\w:.-])[^<>]*>|[^<]+|</gi)) {
    const naam = tag?.toLowerCase();
    if (dicht) { if (naam === dicht) dicht = ""; continue; }
    if (!naam) { if (!heel.startsWith("<!--")) uit.push(heel); } else if (naam === "style" || naam === "script") dicht = `/${naam}`;
    // Excel: hier staat alleen een nummer uit de lijst met teksten, en die lijst lezen we al.
    else if (naam === "c" && /\st="s"/.test(heel) && !heel.endsWith("/>")) dicht = "/c";
    else if (REGEL.test(naam)) uit.push("\n"); else if (SPATIE.test(naam)) uit.push(" ");
  }
  return ontcijfer(uit.join(""));
}
export const netjes = (s: string, max: number) => s.replace(/[\0\ufeff]/g, "").replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s\n]*/g, "\n").trim().slice(0, max);

/** Leest de gevraagde delen uit een zip, samen hooguit MAX_LEZEN: een zip-bom blijft klein. */
function uitZip(file: string, welke: RegExp): Promise<[string, string][]> {
  return new Promise((klaar, mis) => yauzl.open(file, { lazyEntries: true }, (fout, zip) => {
    if (fout || !zip) return mis(fout);
    const delen: [string, string][] = []; let over = MAX_LEZEN, nr = 0;
    const af = () => { zip.close(); klaar(delen.sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))); };
    zip.on("error", mis); zip.on("end", af);
    zip.on("entry", (e: yauzl.Entry) => {
      if (++nr > 5000 || over <= 0) return af();
      if (!welke.test(e.fileName)) return zip.readEntry();
      zip.openReadStream(e, (f, stroom) => {
        if (f || !stroom) return mis(f);
        const stukken: Buffer[] = []; let af2 = false;
        const verder = () => { if (af2) return; af2 = true; delen.push([e.fileName, Buffer.concat(stukken).toString("utf8")]); zip.readEntry(); };
        stroom.on("data", (b: Buffer) => { stukken.push(b.subarray(0, Math.max(0, over))); over -= b.length; if (over <= 0) { verder(); stroom.destroy(); } });
        stroom.on("end", verder); stroom.on("error", (x) => { if (!af2) mis(x); });
      });
    });
    zip.readEntry();
  }));
}

/** `verborgen`: niet de tekst, maar wat een lezer niet meteen ziet (src/lekken/verborgen.ts), als JSON. */
export interface Vraag { file: string; naam: string; soort: string; max: number; verborgen?: boolean }
export async function leesDocumentTekst({ file, naam, soort, max, verborgen }: Vraag): Promise<string> {
  if (verborgen) return JSON.stringify(KIJKT_IN[soort] ? telVerborgen(soort, await uitZip(file, KIJKT_IN[soort])) : []);
  if (INGEPAKT[soort]) return netjes((await uitZip(file, INGEPAKT[soort])).map(([, s]) => zonderXml(s)).join("\n"), max);
  if (OUD.includes(soort)) {
    if (fs.statSync(file).size > MAX_OUD) return "";
    const { leesDocument, platteTekst } = await import(new URL("../web/shared/leesdoc.js", import.meta.url).href);
    return netjes(platteTekst(await leesDocument(fs.readFileSync(file), naam)), max);
  }
  const fd = fs.openSync(file, "r"), b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, max * 4));
  try { fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
  const s = b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8"), tekst = s.includes("\ufffd") ? b.toString("latin1") : s;
  return netjes(WEB.includes(soort) ? zonderXml(tekst) : tekst, max);
}
