/** Kijken wat er in een bestand staat, voor een bijlage (mail.ts) en voor een bestand waar een link naartoe gaat (deling.ts). Geeft alleen de uitslag, nooit de tekst. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { uploadDir } from "../bestanden/store.js";
import { documentTekst } from "../documenttekst.js";
import { leesApart } from "../documentdraad.js";
import { KIJKT_IN, type Verborgen } from "./verborgen.js";
import { naamVerraadt, zoekGevoelig, type Vondst } from "./zoek.js";

/** Zo lang mag het lezen van alles samen duren; wat dan nog niet gelezen is, gaat door. Voor de proef te veranderen. */
export const grenzen = { bijlagen: 8000, bestand: 25 * 1024 ** 2, tekst: 400_000 };
export interface Gezien { gevoelig: Vondst[]; verborgen: Verborgen[] }
/** Een kort merkteken van een bestand of van wat er gevonden is. */
export const merk = (s: Buffer | object) => crypto.createHash("sha256").update(Buffer.isBuffer(s) ? s : JSON.stringify(s)).digest("base64url").slice(0, 22);

/** Wat we net al lazen: na "Toch versturen" komt hetzelfde bericht nog eens langs. */
const gezien = new Map<string, Gezien>();
async function lees(file: string, naam: string): Promise<Gezien> {
  const soort = path.extname(naam).slice(1).toLowerCase(), tekst = await documentTekst(file, `bestand.${soort}`, grenzen.tekst).catch(() => "");
  const verborgen: Verborgen[] = KIJKT_IN[soort] ? await leesApart({ file, naam: "bestand", soort, max: 0, verborgen: true }).then(JSON.parse, () => []) : [];
  return { gevoelig: zoekGevoelig(tekst, { document: true }), verborgen };
}
async function leesBijlage(naam: string, content: Buffer): Promise<Gezien> {
  const map = uploadDir(), file = path.join(map, "bijlage");
  try { fs.writeFileSync(file, content); return await lees(file, naam); } finally { fs.rmSync(map, { recursive: true, force: true }); }
}
/** `sleutel`: hetzelfde voor dezelfde inhoud. Is het niet op tijd gelezen, dan komt er niets terug. */
async function opTijd(sleutel: string, klaar: number, doe: () => Promise<Gezien>): Promise<Gezien | undefined> {
  const al = gezien.get(sleutel); if (al || Date.now() >= klaar) return al;
  const werk = doe().then((x) => { if (gezien.size > 200) gezien.clear(); gezien.set(sleutel, x); return x; }).catch(() => undefined);
  let t: NodeJS.Timeout | number | undefined;
  try { return await Promise.race([werk, new Promise<undefined>((r) => { t = setTimeout(r, klaar - Date.now()); })]); } finally { clearTimeout(t); }
}
const uitslag = (g: Gezien | undefined, naam: string): Gezien => { const n = naamVerraadt(naam); return { gevoelig: g?.gevoelig.length ? g.gevoelig : n ? [n] : [], verborgen: g?.verborgen ?? [] }; };

export async function bekijk(lijst: { filename: string; content: Buffer }[]): Promise<{ naam: string; uit: Gezien }[]> {
  const klaar = Date.now() + grenzen.bijlagen, uit: { naam: string; uit: Gezien }[] = [];
  for (const { filename: naam, content } of lijst) {
    const g = content.length > grenzen.bestand ? undefined : await opTijd(`${merk(content)}${path.extname(naam).toLowerCase()}`, klaar, () => leesBijlage(naam, content));
    uit.push({ naam: naam.slice(0, 200), uit: uitslag(g, naam) });
  }
  return uit;
}
/** Een bestand dat al op deze server staat. `tekst`: wat er bij het scannen al uit gelezen is, bijvoorbeeld uit een foto van papier. */
export async function bekijkBestand(file: string | null, f: { name: string; sha256: string | null; size: number | null }, tekst = ""): Promise<Gezien> {
  const g = !file || (f.size ?? 0) > grenzen.bestand ? undefined : await opTijd(`${f.sha256}${path.extname(f.name).toLowerCase()}`, Date.now() + grenzen.bijlagen, () => lees(file, f.name)), scan = g?.gevoelig.length ? [] : zoekGevoelig(tekst, { document: true });
  return uitslag(scan.length ? { gevoelig: scan, verborgen: g?.verborgen ?? [] } : g, f.name);
}
