/**
 * Bestanden die bij Google Drive, OneDrive of andere opslag blijven staan, en die je hier toch ziet en opent.
 *
 * De lijst hebben we al: het bijhouden (index.ts) weet van alles daar de naam, de map en de datum (gdrive_ding). Staat een bron in
 * gdrive_elders, dan halen we de inhoud niet op, en telt er niets mee in je ruimte. Pas als iemand iets opent, komt de inhoud langs:
 *  - klein: één keer helemaal, in een tijdelijke kopie op de server. Zo kan de browser erin bladeren en doorspoelen, ook als de dienst dat niet kan;
 *  - groot, of als er weinig ruimte is: rechtstreeks door, in de stukken waar de browser om vraagt. Een film begint dan meteen.
 * De tijdelijke kopieën zijn geen bewaarplek: ze gaan vanzelf weg (Regels, "Hoe lang een tijdelijke kopie van elders blijft").
 *
 * Bij de dienst verandert er ook hier nooit iets. Wat we laten zien volgt dezelfde keuze van mappen en filters als het ophalen (keuze.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyReply, FastifyRequest } from "fastify";
import { fail } from "../bestanden/basis.js";
import { viewType } from "../bestanden/store.js";
import { veiligeKop } from "../bestanden/stuur.js";
import { sendFileRange } from "../bereik.js";
import { eldersUren } from "../bewaren.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { netteNaam } from "../import/bestanden.js";
import { koppeling } from "../koppelingen/index.js";
import type { Inhoud, Koppeling } from "../koppelingen/basis.js";
import { inOmgevingSql, metOmgeving } from "../omgevingen/index.js";
import { maakBeeld } from "../photos/beeld.js";
import { houdVrij, schijfmeter } from "../schijfruimte.js";
import { boundedWork, storageFull } from "../work.js";
import { perWoord, zoekbron } from "../zoeken.js";
import { blocked, dingVan, ELDERS_FEATURE, lezerVan, naamVan, type Bron, type Ding } from "./index.js";
import { alsBestand, GROEPEN, leesKeuze } from "./keuze.js";
import { Later, lezer } from "./lezer.js";

const MB = 1024 ** 2, GB = 1024 ** 3, UUR = 36e5, NIET_BEWAREN = "no-store";
/** Tot zo groot halen we iets eerst helemaal op. De test maakt dit kleiner. */
export const GRENS = { heel: 64 * MB };

// ───────── Wat er te zien is ─────────

export type Elders = Bron & { naam: string; kfout: string | null; omgeving?: number };
/** Alles wat deze persoon ergens anders laat staan. */
export function mijnElders(me: number, omgeving?: number): Elders[] {
  if (runtime.featureMissing(ELDERS_FEATURE)) return [];
  return (db.prepare(`SELECT b.*, k.dienst, k.naam, k.fout AS kfout, 1 AS laten${metOmgeving(me, "elders", "b.koppeling_id")} FROM gdrive_elders e JOIN gdrive_bron b ON b.koppeling_id = e.koppeling_id JOIN koppelingen k ON k.id = b.koppeling_id
    WHERE b.user_id = ? AND ${inOmgevingSql(me, omgeving, "elders", "b.koppeling_id")} ORDER BY b.gemaakt, b.koppeling_id`).all(me) as Elders[]).filter((b) => { const l = lezer(b.dienst); return l && !blocked(b.dienst) && (l.mag?.(me, b.koppeling_id) ?? true); });
}
/** Wat van deze bron te zien is. Een map boven een gekozen map hoort erbij, anders kom je er niet. */
function zicht(b: Bron): { sql: string; params: string[] } {
  const k = leesKeuze(b.keuze), boven = [...new Set(k.mappen.filter((m) => m.aan).flatMap((m) => m.ouders))], zonderFilter = !k.vanaf && !k.max && k.soorten.length === GROEPEN.length;
  // Een formulier van Google, of iets te groot om op te halen: dat kun je nog wel bij de dienst zelf openen. Op `!` eindigt alleen ons eigen teken voor een map op slot.
  return { sql: `(koppeling_id = ? AND weg = 0 AND (mee = 1${zonderFilter ? " OR (reden IN ('soort','dicht','groot') AND drive_id NOT LIKE '%!')" : ""}${boven.length ? " OR (is_map = 1 AND drive_id IN (SELECT value FROM json_each(?)))" : ""}))`,
    params: [b.koppeling_id, ...(boven.length ? [JSON.stringify(boven)] : [])] };
}
/** Het adres op het scherm: #bestanden/elders/<bron>/<map>. */
export const schermPlek = (b: Bron, id?: string | null) => `elders/${b.koppeling_id}${id && id !== b.wortel ? `/${encodeURIComponent(id)}` : ""}`;
/** Een document van Google zelf heeft geen vaste grootte: het bestand wordt pas gemaakt als je het opent. */
const maat = (d: Ding) => (alsBestand(d.soort) === undefined ? d.grootte : 0);
const HEEFT_BEELD = /\.(heic|heif|tiff?)$/i;
export function toonDing(b: Bron, d: Ding) {
  const basis = { id: schermPlek(b, d.drive_id), ding: d.drive_id, elders: b.koppeling_id, isMap: !!d.is_map, gewijzigd: d.gewijzigd, dicht: false };
  if (d.is_map) return { ...basis, naam: d.naam, grootte: 0, soort: null };
  const naam = naamVan(d), kan = alsBestand(d.soort) !== null && !d.dicht, adres = (wat: string) => `/api/elders/${b.koppeling_id}/${wat}?${new URLSearchParams({ ding: d.drive_id, v: sleutelVan(d).slice(0, 16) })}`;
  return { ...basis, naam, grootte: maat(d), soort: kan ? viewType(naam) : null, dicht: !kan, ...(kan ? { adres: adres(`inhoud/${encodeURIComponent(netteNaam(naam))}`), ...(HEEFT_BEELD.test(naam) ? { beeldAdres: adres("beeld") } : {}) } : {}) };
}
/** De mappen boven een map, te beginnen bij de bron zelf. */
export function padNaar(b: Bron, id: string | null): { id: string; name: string }[] {
  const uit: { id: string; name: string }[] = [];
  for (let m = id; m && m !== b.wortel && uit.length < 100;) { const d = dingVan(b.koppeling_id, m); if (!d) break; uit.unshift({ id: schermPlek(b, m), name: d.naam }); m = d.ouder; }
  return [{ id: schermPlek(b), name: b.mapnaam }, ...uit];
}
/** Alleen wat iemand ook in de lijst ziet. */
export function zichtbaar(b: Bron, id: string): Ding {
  const z = zicht(b), d = db.prepare(`SELECT * FROM gdrive_ding WHERE ${z.sql} AND drive_id = ?`).get(...z.params, id) as Ding | undefined;
  if (!d) throw fail(404, "Dit staat daar niet meer.");
  return d;
}
const NAAM = "naam COLLATE NOCASE, drive_id";
export const VOLGORDE = { naam: NAAM, "naam-af": "naam COLLATE NOCASE DESC, drive_id DESC", nieuw: "gewijzigd DESC, drive_id", oud: `gewijzigd, ${NAAM}`, groot: "grootte DESC, drive_id", klein: `grootte, ${NAAM}`, soort: `CASE WHEN instr(naam, '.') THEN lower(replace(naam, rtrim(naam, replace(naam, '.', '')), '')) ELSE '' END, ${NAAM}` };
export type Volgorde = keyof typeof VOLGORDE;
export function lijst(b: Bron, o: { in?: string; woorden?: string[]; sorteer?: Volgorde; tussen?: string; vanaf?: number; aantal?: number }): { totaal: number; rijen: Ding[] } {
  const z = zicht(b), w = o.woorden?.length ? perWoord("instr(plat(naam), ?)", o.woorden) : { sql: "ouder = ?", params: [o.in ?? b.wortel ?? ""] }, van = `FROM gdrive_ding WHERE ${z.sql} AND ${w.sql}`, params = [...z.params, ...w.params];
  return { totaal: db.prepare(`SELECT COUNT(*) ${van}`).pluck().get(...params) as number, rijen: db.prepare(`SELECT * ${van} ORDER BY ${o.tussen ? "" : "is_map DESC, "}${VOLGORDE[o.sorteer ?? "naam"]} LIMIT ? OFFSET ?`).all(...params, o.aantal ?? 100, o.vanaf ?? 0) as Ding[] };
}

zoekbron({ soort: "elders", titel: "Bestanden elders", icoon: "wolk", zoek(me, woorden, aantal, vanaf, k) {
  const bronnen = new Map(mijnElders(me, k.omgeving).map((b) => [b.koppeling_id, b])); if (!bronnen.size) return { totaal: 0, items: [] };
  const deel = [...bronnen.values()].map(zicht), w = perWoord("instr(plat(naam), ?)", woorden), van = `FROM gdrive_ding WHERE (${deel.map((z) => z.sql).join(" OR ")}) AND ${w.sql}`, params = [...deel.flatMap((z) => z.params), ...w.params];
  const rijen = db.prepare(`SELECT * ${van} ORDER BY is_map DESC, gewijzigd DESC, drive_id LIMIT ? OFFSET ?`).all(...params, aantal, vanaf) as Ding[];
  return { totaal: db.prepare(`SELECT COUNT(*) ${van}`).pluck().get(...params) as number, items: rijen.map((d) => {
    const b = bronnen.get(d.koppeling_id)!;
    return { ...toonDing(b, d), titel: naamVan(d), in: schermPlek(b, d.ouder), sub: padNaar(b, d.ouder).map((p) => p.name).join(" / "), datum: d.is_map ? null : d.gewijzigd, ...(b.omgeving ? { omgeving: b.omgeving } : {}) };
  }) };
} });

// ───────── Openen ─────────

/** Het lag aan de andere dienst. Niet 502: dan denkt de app dat je eigen cloud weg is, en komt de tekst niet op het scherm. */
export const daarFout = (tekst: string) => fail(424, tekst);
/** Wat er bij de dienst misging, in gewone taal. Een 401 van die dienst is geen 401 van ons: dan zou de app denken dat je hier niet meer bent ingelogd. */
function daarMis(b: Bron, e: unknown): unknown {
  const status = (e as { statusCode?: number }).statusCode, { naam } = lezerVan(b); if (isNotLeader(e) || storageFull(e)) return e;
  if (status === 401) return fail(409, "Je moet je opnieuw aanmelden. Dat kan bij Instellingen, Koppelingen.");
  if (e instanceof Later) return daarFout(`${naam} is nu niet bereikbaar. Probeer het straks opnieuw.`);
  if (status) return status < 500 ? e : daarFout((e as Error).message);
  console.error("bestand elders:", (e as { code?: string }).code ?? (e as Error).name);
  return daarFout("Het ophalen brak af. Probeer het opnieuw.");
}
export async function daar<T>(b: Bron, werk: (k: Koppeling) => Promise<T>): Promise<T> {
  try { return await werk(koppeling(b.user_id, b.koppeling_id)); } catch (e) { throw daarMis(b, e); }
}
const inhoud = (b: Bron, d: Ding, bereik?: string): Promise<Inhoud> => daar(b, (k) => lezerVan(b).inhoud(k, d, bereik));
/** Verandert het daar, dan is de versie anders en halen we het opnieuw. */
const sleutelVan = (d: Ding) => crypto.createHash("sha256").update(JSON.stringify([d.koppeling_id, d.drive_id, d.versie])).digest("hex");

const MAP = path.join(config.dataDir, "tmp", "elders");
const bezig = new Map<string, Promise<string | null>>();
/** Niet elke dienst zegt hoe groot iets is. Wat te groot bleek, proberen we niet bij elk stuk opnieuw. */
const teGroot = new Set<string>();
class TeGroot extends Error {}
const past = (n: number) => { const r = schijfmeter.ruimte(config.dataDir); return !r || r.vrij - n > 2 * houdVrij(r.totaal); };
async function gebruikt(f: string) { const nu = new Date(); await fs.promises.utimes(f, nu, nu).catch(() => {}); return f; }
/** Eén keer maken, ook als er meer tegelijk om vragen. */
async function bewaard(naam: string, maak: (tmp: string) => Promise<boolean>): Promise<string | null> {
  const doel = path.join(MAP, naam); if (fs.existsSync(doel)) return gebruikt(doel);
  const loopt = bezig.get(naam); if (loopt) return loopt;
  const werk = boundedWork("elders", 4, async () => {
    fs.mkdirSync(MAP, { recursive: true }); const tmp = path.join(MAP, `.${crypto.randomUUID()}`);
    try { if (!await maak(tmp)) return null; await fs.promises.rename(tmp, doel); return doel; } finally { await fs.promises.rm(tmp, { force: true }); }
  }).finally(() => { bezig.delete(naam); if (Date.now() - geveegd > 60_000) void veegElders().catch(() => {}); });
  bezig.set(naam, werk); return werk;
}
/** Het hele bestand op de server. null = daarvoor is het te groot, of er is te weinig ruimte. */
async function tijdelijk(b: Bron, d: Ding): Promise<string | null> {
  const sleutel = sleutelVan(d); if (maat(d) > GRENS.heel || teGroot.has(sleutel)) return null;
  return bewaard(sleutel, async (tmp) => {
    if (!past(maat(d) || 10 * MB)) return false;
    const r = await inhoud(b, d); let n = 0;
    try {
      await pipeline(r.inhoud, async function* (bron: AsyncIterable<Buffer>) { for await (const s of bron) { n += s.length; if (n > GRENS.heel) throw new TeGroot(); yield s; } }, fs.createWriteStream(tmp));
      return true;
    } catch (e) {
      if (e instanceof TeGroot) { if (teGroot.size > 1000) teGroot.clear(); teGroot.add(sleutel); return false; }
      if (storageFull(e)) return false; throw daarMis(b, e);
    }
  });
}
/** Haalt het alvast. Zo staat er bij een fout gewone tekst op het scherm, en geen leeg venster. */
export async function zetKlaar(b: Bron, d: Ding): Promise<void> {
  if (!await tijdelijk(b, d)) (await inhoud(b, d, "bytes=0-0")).inhoud.destroy();
}
export async function stuurElders(req: FastifyRequest, reply: FastifyReply, b: Bron, d: Ding, download: boolean) {
  const local = await tijdelijk(b, d); if (local) return sendFileRange(req, reply, local, veiligeKop(reply, naamVan(d), download), NIET_BEWAREN);
  const stuk = /^bytes=(?:\d+-\d*|-\d+)$/.test(req.headers.range ?? "") ? req.headers.range : undefined, r = await inhoud(b, d, stuk), waar = r.kop["content-range"] ?? "";
  if (r.status === 416) { r.inhoud.destroy(); return reply.code(416).header("Content-Range", /^bytes \*\/\d+$/.test(waar) ? waar : "bytes */*").send(); }
  if (r.status === 206 && !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(waar)) { r.inhoud.destroy(); throw daarFout("Het ophalen brak af. Probeer het opnieuw."); }
  reply.code(r.status).header("Content-Type", veiligeKop(reply, naamVan(d), download)).header("Cache-Control", NIET_BEWAREN);
  if (r.status === 206) reply.header("Content-Range", waar).header("Accept-Ranges", "bytes");
  // Kwam het ingepakt binnen, dan is het hier al uitgepakt en klopt de lengte niet meer.
  if (!r.kop["content-encoding"] && /^\d+$/.test(r.kop["content-length"] ?? "")) reply.header("Content-Length", r.kop["content-length"]);
  return reply.send(r.inhoud);
}
/** Een foto die de browser zelf niet kent (HEIC, TIFF), op schermformaat. */
export async function stuurBeeld(req: FastifyRequest, reply: FastifyReply, b: Bron, d: Ding) {
  const mis = () => fail(415, "Dit plaatje kan je cloud niet lezen. Downloaden kan wel."), local = HEEFT_BEELD.test(naamVan(d)) ? await tijdelijk(b, d) : null; if (!local) throw mis();
  const f = await bewaard(`${sleutelVan(d)}.webp`, async (tmp) => { await boundedWork("beeld", 2, () => maakBeeld(local, null, "groot", tmp, naamVan(d)), 200); return true; }).catch(() => { throw mis(); });
  return sendFileRange(req, reply, f!, "image/webp", NIET_BEWAREN);
}
/** De inhoud om er een eigen kopie van te maken: van de tijdelijke kopie als die er is, anders van de dienst. */
export async function leesElders(b: Bron, d: Ding) {
  const local = path.join(MAP, sleutelVan(d)); return fs.existsSync(local) ? fs.createReadStream(await gebruikt(local)) : (await inhoud(b, d)).inhoud;
}
/** Waar je dit bij de dienst zelf opent. */
export async function adresDaar(b: Elders, d: Ding): Promise<string | null> {
  const adres = await daar(b, async (k) => await lezerVan(b).openDaar?.(k, d, b.naam.split(", ").slice(1).join(", ")) ?? null);
  return adres && /^https?:\/\//.test(adres) ? adres : null;
}

// ───────── Opruimen ─────────

let geveegd = 0;
/** Wat lang niet geopend is gaat weg, en samen blijven ze klein: hooguit 1 GB, en nooit meer dan een vijfde van wat er vrij is. */
export async function veegElders(nu = Date.now()) {
  geveegd = Date.now(); const oud = nu - eldersUren() * UUR, er: { f: string; n: number; t: number }[] = [];
  for (const naam of await fs.promises.readdir(MAP).catch(() => [] as string[])) {
    const f = path.join(MAP, naam), s = await fs.promises.stat(f).catch(() => null); if (!s) continue;
    if (s.mtimeMs < oud) await fs.promises.rm(f, { force: true }); else if (!naam.startsWith(".")) er.push({ f, n: s.size, t: s.mtimeMs });
  }
  let som = er.reduce((n, x) => n + x.n, 0); const r = schijfmeter.ruimte(config.dataDir), grens = r ? Math.min(GB, (r.vrij + som) / 5) : GB;
  for (const x of er.sort((a, b) => a.t - b.t)) { if (som <= grens) break; await fs.promises.rm(x.f, { force: true }); som -= x.n; }
}
/** Iemand kan er niet meer bij: dan ook niet bij wat hier nog even bewaard werd. Vraag dit voordat de lijst weg is. */
export function vergeetElders(koppeling: string) {
  const er = new Set(fs.existsSync(MAP) ? fs.readdirSync(MAP) : []); if (!er.size) return;
  for (const d of db.prepare("SELECT koppeling_id, drive_id, versie FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 0").iterate(koppeling) as IterableIterator<Ding>) { const s = sleutelVan(d); for (const naam of [s, `${s}.webp`]) if (er.has(naam)) fs.rmSync(path.join(MAP, naam), { force: true }); }
}
/** Na een herstart beginnen we leeg. */
export function startElders(): () => void {
  fs.rmSync(MAP, { recursive: true, force: true });
  const timer = setInterval(() => void veegElders().catch(() => {}), 10 * 60_000); timer.unref();
  return () => clearInterval(timer);
}
