/**
 * Een groot, lastig archief zoals Google Takeout het levert, met precies bekend wat eruit moet komen. Voor test/groot-archief.test.ts
 * (klein, bij elk voorstel) en scripts/proef-groot.ts (tienduizenden mails en foto's). Steeds hetzelfde bij dezelfde aantallen.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { ZipArchive } from "archiver";
import sharp from "sharp";

export const sha = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const wachtOp = async (s: fs.WriteStream, b: Buffer | string) => { if (!s.write(b)) await once(s, "drain"); };

// ───────── Mail ─────────

export interface Mailtje { raw: Buffer; labels: string[]; soort: string; datum: number | null; dubbel: boolean }
const START = Date.UTC(2009, 0, 1), WOORDEN = "factuur vergadering vakantie rekening school foto bestelling afspraak verslag groeten bevestiging recept".split(" ");
/** Bericht nummer n. Elk vijftigste groepje heeft de eigenaardigheden die in echte archieven voorkomen. */
export function mailtje(n: number): Mailtje {
  const soort = ["gewoon", "zonder-id", "zelfde-id", "from-regel", "bijlage", "latin1", "zonder-datum", "html", "kapotte-mime", "lange-regel", "dubbel", "leeg", "rare-datum"][n % 25] ?? "gewoon";
  if (soort === "dubbel") return { ...mailtje(n - 10), dubbel: true };
  const datum = START + n * 97 * 60_000, w = (k: number) => WOORDEN[(n * 7 + k * 3) % WOORDEN.length];
  const labels = [["Inbox", "Unread"], ["Archived", "Opened"], ["Sent", "Opened"], ["Inbox", "Opened", "Werk/Klanten"], ["Archived", "Familie, thuis"]][n % 5];
  const kop = [`From: ${w(1)} <afzender${n % 300}@elders.test>`, "To: rene@groot.test", `Subject: ${w(2)} ${w(3)} ${n}`];
  if (soort !== "zonder-id") kop.push(`Message-ID: ${soort === "zelfde-id" ? "<1@kapotte-verzender.test>" : `<bericht-${n}@elders.test>`}`);
  if (soort === "rare-datum") kop.push("Date: gisteren, ergens rond het middaguur"); else if (soort !== "zonder-datum") kop.push(`Date: ${new Date(datum).toUTCString()}`);
  if (n % 9 === 0 && n > 20 && soort === "gewoon") kop.push(`In-Reply-To: <bericht-${n - 9}@elders.test>`);
  let tekst = `${w(4)} ${w(5)} nummer ${n}.\r\n`.repeat(1 + (n % 30));
  let raw: Buffer;
  if (soort === "bijlage") {
    const inhoud = crypto.createHash("shake256", { outputLength: 60_000 }).update(`bijlage ${n % 200}`).digest(); // dezelfde bijlage komt vaker voor
    raw = Buffer.from([...kop, "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="grens"', "", "--grens", "Content-Type: text/plain; charset=utf-8", "", tekst, "--grens", 'Content-Type: application/pdf; name="factuur.pdf"', 'Content-Disposition: attachment; filename="factuur.pdf"', "Content-Transfer-Encoding: base64", "", inhoud.toString("base64").replace(/.{76}/g, "$&\r\n"), "--grens--", ""].join("\r\n"));
  } else if (soort === "latin1") raw = Buffer.from([...kop, "Content-Type: text/plain; charset=iso-8859-1", "Content-Transfer-Encoding: 8bit", "", `Café, überhaupt, geïnd ${n}`, ""].join("\r\n"), "latin1");
  else if (soort === "html") raw = Buffer.from([...kop, "MIME-Version: 1.0", "Content-Type: text/html; charset=utf-8", "", `<html><body>${`<p>${w(6)} ${n}</p>`.repeat(400)}</body></html>`, ""].join("\r\n"));
  else if (soort === "kapotte-mime") raw = Buffer.from([...kop, "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="weg"', "", "--weg", "Content-Type: text/plain", "", tekst].join("\r\n"));
  else {
    if (soort === "from-regel") tekst += "From jou hoorde ik in 2019\r\n>From Piet kwam niets\r\nFrom piet@elders.test Mon Jan 01 00:00:00 2024\r\n";
    if (soort === "lange-regel") tekst = `${"x".repeat(200_000)}\r\n`;
    if (soort === "leeg") tekst = "";
    raw = Buffer.from([...kop, "", tekst].join("\r\n"));
  }
  return { raw, labels, soort, datum: soort === "zonder-datum" || soort === "rare-datum" ? null : datum, dubbel: false };
}
/** Zoals Takeout een bericht in een mbox zet: eigen kopregels erbij, "From " aan het begin van een regel ontweken. */
const kopVanGoogle = (n: number, m: Mailtje) => Buffer.concat([Buffer.from(`X-GM-THRID: ${1000 + n}\r\nX-Gmail-Labels: ${m.labels.map((l) => (l.includes(",") ? `"${l}"` : l)).join(",")}\r\n`), m.raw]);
export async function schrijfMbox(file: string, aantal: number): Promise<{ uniek: Map<string, Mailtje & { nr: number }>; bytes: number }> {
  const s = fs.createWriteStream(file), uniek = new Map<string, Mailtje & { nr: number }>();
  for (let n = 0; n < aantal; n++) {
    const m = mailtje(n), nr = m.dubbel ? n - 10 : n, raw = kopVanGoogle(nr, m);
    if (!m.dubbel) uniek.set(sha(Buffer.concat([raw, Buffer.from("\r\n")])), { ...m, nr }); // met de lege regel die een mbox tussen berichten zet
    await wachtOp(s, `From ${1000 + n}@xxx ${new Date(START + n * 97 * 60_000).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, "$1 $3 $2 $5 +0000 $4")}\r\n`);
    await wachtOp(s, Buffer.from(raw.toString("latin1").replace(/^(>*From )/gm, ">$1"), "latin1"));
    await wachtOp(s, "\r\n");
  }
  s.end(); await once(s, "close");
  return { uniek, bytes: fs.statSync(file).size };
}

// ───────── Foto's ─────────

export interface Foto { naam: string; map: string; sha: string; takenAt: number; favoriet: boolean; omschrijving?: string; albums: string[] }
/** Een kleine echte JPEG die nergens anders gelijk aan is: het nummer staat erachter, wat elke lezer negeert. */
let basis: Buffer | undefined;
export async function plaatje(n: number, soort = "") {
  basis ??= await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 40, g: 120, b: 200 } } }).jpeg().toBuffer();
  return Buffer.concat([basis, Buffer.from(`${soort}#${n}`)]);
}
const sidecar = (title: string, at: number, extra: object = {}) => JSON.stringify({ title, photoTakenTime: { timestamp: String(at / 1000) }, geoData: { latitude: 0, longitude: 0 }, ...extra });

/**
 * Takeout met `aantal` foto's, over `delen` zips. Het metadatabestand staat steeds in een ander deel dan de foto, namen komen dubbel
 * voor zoals "IMG_1(1).jpg", elke tiende foto staat ook in een album zonder metadata, en er zitten bijzondere namen en soorten tussen.
 */
export async function schrijfTakeout(dir: string, aantal: number, delen: number): Promise<{ zips: string[]; fotos: Map<string, Foto> }> {
  const fotos = new Map<string, Foto>(), zips: string[] = [], klaar: Promise<unknown>[] = [];
  const zip = Array.from({ length: delen }, (_, i) => {
    const file = path.join(dir, `takeout-${String(i + 1).padStart(3, "0")}.zip`), z = new ZipArchive({ store: true }), out = fs.createWriteStream(file);
    zips.push(file); klaar.push(once(out, "close")); z.pipe(out); return z;
  });
  const T = "Takeout/Google Foto's", laat = new Date(Date.UTC(2026, 11, 1));
  const zet = async (deel: number, name: string, data: Buffer | string) => { const z = zip[deel % delen], e = once(z, "entry"); z.append(data, { name: `${T}/${name}`, date: laat }); await e; };
  for (let n = 0; n < aantal; n++) {
    const jaar = 2010 + (n % 12), at = Date.UTC(jaar, n % 12, 1 + (n % 28), 10, 0, n % 60), map = `Foto's uit ${jaar}`;
    // Twee foto's met dezelfde naam in dezelfde map: de tweede heet bij Google "IMG_7(1).jpg", met "IMG_7.jpg.supplemental-metadata(1).json".
    const paar = Math.floor(n / 24), tweede = Math.floor(n / 12) % 2 === 1, kern = `IMG_${paar}`, naam = `${kern}${tweede ? "(1)" : ""}.jpg`;
    const data = await plaatje(n), extra = { ...(n % 17 === 0 ? { favorited: true } : {}), ...(n % 13 === 0 ? { description: `Omschrijving ${n}` } : {}) };
    const f: Foto = { naam, map, sha: sha(data), takenAt: at, favoriet: n % 17 === 0, omschrijving: n % 13 === 0 ? `Omschrijving ${n}` : undefined, albums: [] };
    fotos.set(f.sha, f);
    await zet(n, `${map}/${naam}`, data);
    await zet(n + 1, `${map}/${kern}.jpg.supplemental-metadata${tweede ? "(1)" : ""}.json`, sidecar(`${kern}.jpg`, at, extra));
    if (n % 10 === 0) { f.albums.push("Vakantie"); await zet(0, `Vakantie/${n}-${naam}`, data); }
  }
  for (const z of zip) await z.finalize();
  await Promise.all(klaar);
  return { zips, fotos };
}
