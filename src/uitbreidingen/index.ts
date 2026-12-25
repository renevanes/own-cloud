/**
 * Uitbreidingen van anderen. Zo'n uitbreiding is één bestand dat in een afgesloten venster op het scherm draait (venster.ts), nooit op de
 * server. Ze kan alleen wat de persoon toestond, via hetzelfde koppelvlak als een programma met een sleutel (src/platform), en naar buiten
 * alleen via de cloud en alleen naar de adressen die ze vooraf noemde.
 *
 * Een pakket heet naar zijn inhoud. Komt er een nieuwe versie, dan is dat een ander pakket en vraagt de cloud het opnieuw.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geldt, registreerInstelling } from "../beleid/index.js";
import { config } from "../config.js";
import { openJson, sealJson } from "../cluster/crypto.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import type { Recht, Sleutel } from "../platform/sleutels.js";
import { OWNER_ID } from "../users.js";
import { haalOp } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { leesManifest, MAX_BESTAND, vingerafdruk, type Manifest } from "./manifest.js";

export const UITBREIDINGEN_FEATURE = "uitbreidingen-v1";
export const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(UITBREIDINGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Uitbreidingen toevoegen kan zodra alle dataservers de nieuwste versie draaien." : null);

registreerVertrek({ id: "uitbreidingen", naam: "Uitbreidingen", tabellen: ["uitbreidingen", "uitbreiding_opslag"], eigen: true });
type Beleid = "uit" | "lijst" | "alles";
const STRENG: Beleid[] = ["uit", "lijst", "alles"];
registreerInstelling({ id: "uitbreidingen", naam: "Uitbreidingen van anderen", uitleg: "Wat mensen in deze cloud mogen toevoegen.", soort: "keuze", standaard: "lijst", alleenBeheer: true,
  keuzes: [["uit", "Niets"], ["lijst", "Alleen uit de lijst"], ["alles", "Ook van een eigen adres"]], strengst: (a: Beleid, b: Beleid) => STRENG[Math.min(STRENG.indexOf(a), STRENG.indexOf(b))] });
/** De eigenaar beslist zelf, behalve als de aanbieder het vastzette. */
export function beleid(userId: number): Beleid {
  const g = geldt("uitbreidingen", userId);
  return userId === OWNER_ID && g.laag !== "dienst" ? "alles" : g.waarde as Beleid;
}

// ───────── Pakketten ─────────

export interface Pakket { id: string; html: string; bron: string | null; manifest: Manifest; lijst: boolean; vast: boolean }
const map = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../uitbreidingen");
let vaste: Pakket[] | undefined;
/** Uitbreidingen die met Eigen Cloud meekomen. Ze draaien in hetzelfde afgesloten venster als die van een ander. */
const meegeleverd = () => (vaste ??= (fs.existsSync(map) ? fs.readdirSync(map).filter((n) => n.endsWith(".html")).sort() : []).map((n) => {
  const html = fs.readFileSync(path.join(map, n), "utf8"); return { id: vingerafdruk(html), html, bron: null, manifest: leesManifest(html), lijst: true, vast: true };
}));
interface PakketRij { id: string; html: string; bron: string | null; lijst: number }
const vanRij = (r: PakketRij): Pakket => ({ id: r.id, html: r.html, bron: r.bron, manifest: leesManifest(r.html), lijst: !!r.lijst, vast: false });
export function pakket(id: string): Pakket | undefined {
  const r = db.prepare("SELECT * FROM uitbreiding_pakketten WHERE id = ?").get(id) as PakketRij | undefined;
  return meegeleverd().find((p) => p.id === id) ?? (r && vanRij(r));
}
export const lijst = () => [...meegeleverd(), ...(db.prepare("SELECT * FROM uitbreiding_pakketten WHERE lijst = 1 ORDER BY toegevoegd, id").all() as PakketRij[]).map(vanRij)];

/** Bekijken zonder toe te voegen: van een adres of uit een bestand. Wat niemand toevoegt, is na een dag weer weg. */
export async function bekijk(o: { adres?: string; html?: string }): Promise<Pakket> {
  let html = o.html;
  if (html === undefined) {
    const r = await haalOp(o.adres ?? "", { max: MAX_BESTAND, accept: "text/html" });
    if (r.status !== 200) throw fout("Op dit adres staat geen uitbreiding");
    html = r.tekst;
  }
  const manifest = leesManifest(html), id = vingerafdruk(html), nu = Date.now();
  // Zo kan niemand zich voordoen als iets van Eigen Cloud zelf, of de bewaarde gegevens daarvan overnemen.
  if (!pakket(id) && manifest.id.startsWith("eu.eigencloud.")) throw fout("Een id dat begint met eu.eigencloud. is van Eigen Cloud zelf");
  if (!pakket(id)) db.prepare("INSERT INTO uitbreiding_pakketten (id, naam_id, versie, html, bron, toegevoegd) VALUES (?,?,?,?,?,?)").run(id, manifest.id, manifest.version, html, o.adres ?? null, nu);
  db.prepare("DELETE FROM uitbreiding_pakketten WHERE lijst = 0 AND toegevoegd < ? AND id NOT IN (SELECT pakket FROM uitbreidingen)").run(nu - 864e5);
  return pakket(id)!;
}
/** De eigenaar zet een pakket in de lijst voor iedereen. Een oudere versie van hetzelfde gaat eruit. */
export function zetInLijst(id: string, aan: boolean) {
  const p = pakket(id);
  if (!p) throw fout("Deze uitbreiding bestaat niet meer", 404);
  if (p.vast) throw fout("Deze uitbreiding hoort bij Eigen Cloud en staat altijd in de lijst");
  db.transaction(() => {
    if (aan) db.prepare("UPDATE uitbreiding_pakketten SET lijst = 0 WHERE naam_id = ?").run(p.manifest.id);
    db.prepare("UPDATE uitbreiding_pakketten SET lijst = ? WHERE id = ?").run(aan ? 1 : 0, id);
  })();
}

// ───────── Van iemand ─────────

export interface Rij { id: string; user_id: number; naam_id: string; pakket: string; rechten: string; geheimen: string; gemaakt: number }
const kluis = () => crypto.createHash("sha256").update(`uitbreidingen:${config.sessionSecret}`).digest();
const dicht = (id: string, g: Record<string, string>) => sealJson(kluis(), g, `uitbreiding:${id}`).toString("base64");
const geheimenVan = (r: Rij) => openJson<Record<string, string>>(kluis(), Buffer.from(r.geheimen, "base64"), `uitbreiding:${r.id}`);
export const vanMij = (userId: number) => db.prepare("SELECT * FROM uitbreidingen WHERE user_id = ? ORDER BY gemaakt, id").all(userId) as Rij[];
export const rechtenVan = (r: Rij) => JSON.parse(r.rechten) as Recht[];
export const metGeheim = (r: Rij) => Object.entries(geheimenVan(r)).filter(([, w]) => w).map(([id]) => id);

/** Mag deze persoon dit pakket gebruiken? Ook bij het openen: haalt de eigenaar iets uit de lijst, dan stopt het bij iedereen. */
export function mag(userId: number, p: Pakket) {
  const b = beleid(userId);
  if (b === "uit") throw fout("Uitbreidingen staan uit in deze cloud", 403);
  if (b === "lijst" && !p.lijst) throw fout("Deze uitbreiding staat niet in de lijst. De eigenaar van de cloud kan haar erin zetten.", 403);
}
/** Een meegeleverde uitbreiding gaat met Eigen Cloud mee naar een nieuwe versie, tenzij die iets meer wil: dan vraagt het scherm het eerst. */
export function werkBij(userId: number) {
  for (const r of vanMij(userId)) {
    const n = meegeleverd().find((p) => p.manifest.id === r.naam_id && p.id !== r.pakket), oud = n && pakket(r.pakket);
    if (!n || !oud || oud.bron) continue;
    const meer = n.manifest.rights.some((x) => !oud.manifest.rights.includes(x)) || n.manifest.hosts.some((x) => !oud.manifest.hosts.includes(x)) || JSON.stringify(n.manifest.secrets.map((s) => [s.id, s.host])) !== JSON.stringify(oud.manifest.secrets.map((s) => [s.id, s.host]));
    if (!meer) { bewaar(n); db.prepare("UPDATE uitbreidingen SET pakket = ? WHERE id = ?").run(n.id, r.id); }
  }
}
/** Ook wat meekomt staat bij wie het heeft in de database: na een update van de cloud is dat bestand er niet meer. */
const bewaar = (p: Pakket) => db.prepare("INSERT OR IGNORE INTO uitbreiding_pakketten (id, naam_id, versie, html, bron, toegevoegd) VALUES (?,?,?,?,?,?)").run(p.id, p.manifest.id, p.manifest.version, p.html, p.bron, Date.now());
export function open(userId: number, id: string) {
  const r = db.prepare("SELECT * FROM uitbreidingen WHERE id = ? AND user_id = ?").get(id, userId) as Rij | undefined, p = r && pakket(r.pakket);
  if (!r || !p) throw fout("Deze uitbreiding bestaat niet meer", 404);
  mag(userId, p);
  return { r, p };
}
/** Toevoegen, of een nieuwe versie nemen: opslag en ingevulde sleutels blijven, de rechten zijn wat je nu toestaat. */
export function voegToe(userId: number, o: { pakket: string; rechten: string[]; geheimen: Record<string, string> }) {
  const why = blocked(); if (why) throw fout(why, 409);
  const p = pakket(o.pakket); if (!p) throw fout("Deze uitbreiding bestaat niet meer", 404);
  mag(userId, p);
  const m = p.manifest, oud = vanMij(userId).find((r) => r.naam_id === m.id), id = oud?.id ?? crypto.randomUUID(), was = oud ? geheimenVan(oud) : {}, vorig = oud && pakket(oud.pakket)?.manifest;
  // Een nieuwe versie krijgt wat de oude bewaarde. Dat mag alleen van dezelfde plek, of als de eigenaar haar in de lijst zette.
  if (oud && !p.lijst && p.id !== oud.pakket && p.bron !== (pakket(oud.pakket)?.bron ?? null)) throw fout("Je hebt al een uitbreiding met dit id, van een andere plek. Verwijder die eerst.", 409);
  if (!oud && vanMij(userId).length >= 50) throw fout("Je kunt hooguit 50 uitbreidingen hebben");
  if (o.rechten.some((r) => !m.rights.includes(r))) throw fout("Deze uitbreiding vraagt dat recht niet");
  const geheimen = Object.fromEntries(m.secrets.map((s) => {
    // Een sleutel hoort bij één adres. Wil een nieuwe versie hem ergens anders heen sturen, dan vul je hem opnieuw in.
    const zelfde = vorig?.secrets.some((x) => x.id === s.id && x.host === s.host), w = o.geheimen[s.id]?.trim() || (zelfde ? was[s.id] : "") || "";
    if (w.length > 4000 || /[\0-\x1f\x7f]/.test(w)) throw fout("Er staat een teken in dat hier niet kan");
    return [s.id, w];
  }));
  bewaar(p);
  db.prepare("INSERT INTO uitbreidingen (id, user_id, naam_id, pakket, rechten, geheimen, gemaakt) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pakket = excluded.pakket, rechten = excluded.rechten, geheimen = excluded.geheimen")
    .run(id, userId, m.id, p.id, JSON.stringify(o.rechten), dicht(id, geheimen), oud?.gemaakt ?? Date.now());
  return id;
}
export function haalWeg(id: string) { db.transaction(() => { db.prepare("DELETE FROM uitbreiding_opslag WHERE uitbreiding_id = ?").run(id); db.prepare("DELETE FROM uitbreidingen WHERE id = ?").run(id); })(); }

/** Voor het koppelvlak: een uitbreiding telt als een sleutel met wat de persoon toestond. */
export function alsSleutel(userId: number, id: string): Sleutel {
  const { r, p } = open(userId, id), naam = p.manifest.name;
  return { id: `uitbreiding:${r.id}`, userId, naam: typeof naam === "string" ? naam : naam.nl ?? naam.en ?? p.manifest.id, rechten: rechtenVan(r).filter((x) => p.manifest.rights.includes(x)) };
}

// ───────── Naar buiten ─────────

/** Zet ingevulde sleutels op hun plek, alleen als het verzoek gaat naar het adres waar die sleutel bij hoort. */
export function vulGeheimen(r: Rij, p: Pakket, host: string, tekst: string) {
  if (!tekst.includes("{{secret:")) return tekst;
  const g = geheimenVan(r);
  return tekst.replace(/\{\{secret:([a-z][a-z0-9_]*)\}\}/g, (_x, id: string) => {
    const s = p.manifest.secrets.find((x) => x.id === id);
    if (!s || s.host !== host) throw fout("Deze sleutel hoort niet bij dit adres", 403);
    if (!g[id]) throw fout("Vul bij deze uitbreiding eerst de sleutel in", 409);
    return g[id];
  });
}
