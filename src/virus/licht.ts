// taal: niet vertalen (namen van bestandssoorten)
/**
 * De lichte controle: ziet aan het begin en het einde van een bestand wat het echt is. Kost bijna niets, dus dit draait op elke server en voor elk
 * bestand dat van buiten komt. Het herkent geen virussen (dat doet ClamAV), wel de vormen waarin ze bijna altijd binnenkomen.
 */
import fs from "node:fs";

/**
 * virus: ClamAV of de proefhandtekening. nep: doet zich voor als een document, maar is een programma. Die twee gaan op slot.
 * De rest is gewoon toegestaan, met een zin erbij waarom je moet opletten.
 */
export type Soort = "virus" | "nep" | "programma" | "macro" | "wachtwoord" | "zip" | "webpagina";
export const OP_SLOT = new Set<Soort>(["virus", "nep"]);
const ERNST: Soort[] = ["webpagina", "wachtwoord", "macro", "zip", "programma", "nep", "virus"];
export const erger = (a: Soort, b: Soort) => ERNST.indexOf(a) > ERNST.indexOf(b);

/** Genoeg om de soort te zien, en de lijst met namen achter in een zip van een paar duizend bestanden. */
const BEGIN = 256 * 1024, EINDE = 512 * 1024, MAX_NAMEN = 5000;
export interface Stukken { begin: Buffer; eind: Buffer; size: number }
export const stukkenVan = (b: Buffer): Stukken => ({ begin: b.subarray(0, BEGIN), eind: b.subarray(Math.max(0, b.length - EINDE)), size: b.length });
export function stukkenUit(file: string): Stukken {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, lees = (vanaf: number, n: number) => { const b = Buffer.alloc(n), k = fs.readSync(fd, b, 0, n, vanaf); return b.subarray(0, k); };
    return { begin: lees(0, Math.min(BEGIN, size)), eind: lees(Math.max(0, size - EINDE), Math.min(EINDE, size)), size };
  } finally { fs.closeSync(fd); }
}

// De proefhandtekening die elke virusscanner kent (eicar.org). In stukken, zodat een scanner op je computer niet over deze regel valt.
const PROEF = Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join(""));

const PROGRAMMA = new Set("exe scr com pif cpl msi msp msix appx bat cmd ps1 psm1 vbs vbe js jse wsf wsh hta lnk scf jar reg inf dll sys gadget application apk dmg pkg app deb rpm run sh command iso img vhd vhdx one chm url settingcontent-ms library-ms xll ppam xlam".split(" "));
const DOCUMENT = new Set("pdf doc docx docm xls xlsx xlsm ppt pptx pptm odt ods odp rtf txt csv jpg jpeg png gif heic webp tif tiff mp3 mp4 mov wav zip htm html eml xml".split(" "));
const eind = (naam: string) => /\.([a-z0-9-]{1,20})[\s.]*$/i.exec(naam)?.[1].toLowerCase() ?? "";
/** Tekens waarmee een stuk van een naam achterstevoren op het scherm komt: zo lijkt een programma op een pdf. */
const DRAAIT = /[\u202a-\u202e\u2066-\u2069]/;

/** Een programma voor Windows, Linux of Mac, aan het begin te zien. */
function isProgramma(b: Buffer): boolean {
  if (b.length < 64) return false;
  // "MZ" alleen kan ook gewone tekst zijn: kijk of er op de plek die erin staat echt "PE" volgt.
  if (b[0] === 0x4d && b[1] === 0x5a) { const pe = b.readUInt32LE(0x3c); return pe > 0 && pe + 4 <= b.length && b.toString("latin1", pe, pe + 2) === "PE"; }
  const kop = b.readUInt32BE(0);
  return kop === 0x7f454c46 || kop === 0xcffaedfe || kop === 0xcefaedfe || kop === 0xfeedface || kop === 0xfeedfacf;
}

interface InZip { namen: string[]; dicht: boolean }
/** De namen in een zip, uit de lijst die achteraan staat. Niets wordt uitgepakt. */
export function inZip({ begin, eind: e, size }: Stukken): InZip | null {
  if (begin.length < 4 || begin.readUInt32LE(0) !== 0x04034b50) return null;
  const uit: InZip = { namen: [], dicht: (begin.length > 8 && (begin.readUInt16LE(6) & 1) === 1) };
  let slot = -1; for (let i = e.length - 22; i >= 0; i--) if (e.readUInt32LE(i) === 0x06054b50) { slot = i; break; }
  if (slot < 0) return uit;
  let at = e.readUInt32LE(slot + 16) - (size - e.length);
  // Begint de lijst vóór wat we lazen, zoek dan de eerste regel die er wel helemaal in staat.
  if (at < 0) at = e.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (at >= 0 && at + 46 <= slot && uit.namen.length < MAX_NAMEN && e.readUInt32LE(at) === 0x02014b50) {
    const n = e.readUInt16LE(at + 28); if (e.readUInt16LE(at + 8) & 1) uit.dicht = true;
    uit.namen.push(e.toString("utf8", at + 46, at + 46 + n));
    at += 46 + n + e.readUInt16LE(at + 30) + e.readUInt16LE(at + 32);
  }
  return uit;
}

const OLE = Buffer.from("d0cf11e0a1b11ae1", "hex"), breed = (s: string) => Buffer.from(s, "utf16le"), ergens = (s: Stukken, w: Buffer) => s.begin.includes(w) || s.eind.includes(w);

/** Alleen de proefhandtekening: voor wat iemand zelf in zijn cloud zet. Eigen programma's en zipbestanden zijn gewoon van jezelf. */
export const proef = (s: Stukken): Soort | null => (s.begin.subarray(0, PROEF.length).equals(PROEF) ? "virus" : null);

/** Wat is er aan de hand met een bestand dat van buiten komt? null: niets te zien. */
export function licht(s: Stukken, naam: string): Soort | null {
  if (proef(s)) return "virus";
  // Een oud DOS-programma is hooguit 64 kB; groter is het gewoon een naam als "bevestiging van winkel.com".
  const ext = eind(naam) === "com" && s.size > 65_536 ? "" : eind(naam), delen = naam.toLowerCase().split(".").map((d) => d.trim()), programma = isProgramma(s.begin);
  if (programma || PROGRAMMA.has(ext)) {
    // "factuur.pdf.exe", "factuur.pdf" waar een programma in zit, of een naam die achterstevoren leest.
    if (DRAAIT.test(naam) || (delen.length > 2 && DOCUMENT.has(delen.at(-2)!)) || (programma && DOCUMENT.has(ext))) return "nep";
    return "programma";
  }
  const zip = inZip(s);
  if (zip) {
    const kantoor = zip.namen.some((n) => n === "[Content_Types].xml") || /^(docx?|xls[xmb]?|pp[ts]x|od[tsp]|dotm?)$/.test(ext);
    if (zip.namen.some((n) => /(^|\/)vbaProject\.bin$/i.test(n) || /^(Basic|Scripts)\/.+\.(xml|bas|js|py|bsh)$/i.test(n) && !/script-l[bc]\.xml$/i.test(n))) return "macro";
    if (!kantoor && zip.namen.some((n) => PROGRAMMA.has(eind(n)))) return zip.namen.some((n) => { const d = n.toLowerCase().split("."); return PROGRAMMA.has(eind(n)) && (DRAAIT.test(n) || (d.length > 2 && DOCUMENT.has(d.at(-2)!.trim()))); }) ? "nep" : "zip";
    return zip.dicht ? "wachtwoord" : null;
  }
  // Oudere Word- en Excelbestanden. Met een wachtwoord erop zit ook een nieuw document in deze vorm.
  if (s.begin.subarray(0, 8).equals(OLE)) return ergens(s, breed("EncryptedPackage")) ? "wachtwoord" : ergens(s, breed("_VBA_PROJECT")) || ergens(s, breed("VBA")) ? "macro" : null;
  if (/^(rar|7z)$/.test(ext) && ((s.begin.subarray(0, 4).toString("latin1") === "Rar!") || s.begin.subarray(0, 2).toString("latin1") === "7z")) return ergens(s, Buffer.from(".exe")) || ergens(s, breed(".exe")) ? "zip" : null;
  if (/^(s?html?|xhtml|svg|mhtml?)$/.test(ext) && /<script\b|<form\b|javascript:|http-equiv=["']?refresh/i.test(s.begin.toString("latin1"))) return "webpagina";
  return null;
}
