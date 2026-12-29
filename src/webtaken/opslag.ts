/**
 * Webtaken: wat er bewaard wordt. Een taak met zijn stappen, hoe de laatste keren gingen, welke bestanden er al binnen zijn, en waarmee je server ingelogd blijft.
 * Dat laatste zit op slot met de sleutel van je cloud. Je wachtwoord kent de cloud niet: dat typ je zelf op de website.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { moment } from "../automatisch/uitvoeren.js";
import { stukken, type Als } from "../automatisch/regels.js";
import { addFile, cleanName, freeName, uploadDir } from "../bestanden/store.js";
import { open, seal } from "../cluster/crypto.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { adminMap, mapVoor } from "../inkoop/index.js";
import { lees as instellingen } from "../meldingen/instellingen.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { today } from "../taken/store.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail } from "../werk/basis.js";
import { reserveSpace } from "../work.js";
import type { Opgehaald, Sessie } from "./browser.js";
import { siteVan, type Stap } from "./stappen.js";

export const DEEL = "webtaken", WEBTAKEN_FEATURE = "webtaken-v1", MAX_TAKEN = 50, UUR = 3600_000;
FEATURES.push(WEBTAKEN_FEATURE);
registreerOnderdeel({ id: DEEL, naam: "Webtaken", uitleg: "Doe iets één keer voor op een website, en daarna gaat het vanzelf.", voor: [], label: "proef", icoon: "hand", scherm: true, nodig: "bestanden",
  kan: ["Facturen en andere bestanden ophalen waar je moet inloggen", "Een stand of bedrag opzoeken en bijhouden", "Op vaste momenten, op je telefoon of je eigen server"],
  gegevens: "Je wachtwoord komt nooit in je cloud. Bij banken, betalen en DigiD doet hij niets.",
});
registreerVertrek({ id: DEEL, naam: "Webtaken", eigen: true, tabellen: ["webtaken", "webtaak_keren", "webtaak_bestanden", "webtaak_sessies", "webtaak_herstel"] });
registreerSoort({ id: "webtaken.hulp", onderdeel: "automatisch", deel: DEEL, naam: "Een webtaak heeft je nodig", uitleg: "Als je opnieuw moet inloggen bij een website, of als daar iets veranderd is.", standaard: { telefoon: false, belang: "stil" },
  doen: ["Open de taak en lees waarom hij stopte.", "Log opnieuw in, of doe de stappen nog een keer voor."], knop: "Naar de taak",
  nu: ({ sleutel }) => { const r = db.prepare("SELECT reden FROM webtaken WHERE id = ?").get(sleutel?.split(":")[1] ?? "") as { reden: string } | undefined; return r?.reden ? { klaar: false, tekst: "De taak staat nog stil." } : { klaar: true, tekst: "De taak werkt weer, of je haalde hem weg." }; } });

/** Waarom een taak stopte, in vaste woorden: zo komt er nooit tekst van een website in je logboek of meldingen. "" is gelukt. */
export const REDENEN = ["", "inloggen", "mens", "knop", "veld", "tekst", "twijfel", "domein", "verboden", "akkoord", "nee", "bestand", "deels", "groot", "tijd", "website", "geheugen", "server", "ruimte", "gestopt"] as const;
export type Reden = (typeof REDENEN)[number];
/** Dit gaat niet vanzelf over: iemand moet iets doen. De rest proberen we later nog eens. */
const ZELF = new Set<string>(["inloggen", "mens", "knop", "veld", "tekst", "twijfel", "domein", "verboden", "akkoord", "nee", "bestand", "groot", "server"]);
export type Schema = Omit<Extract<Als, { soort: "tijd" }>, "soort">;
export interface Rij {
  id: string; user_id: number; naam: string; adres: string; waar: "server" | "telefoon"; breed: number; domeinen: string; stappen: string; schema: string | null; map: string;
  gemaakt: number; gewijzigd: number; geprobeerd: number | null; gelukt: number | null; reden: Reden; stap: number; mis: number;
}
export interface Uitkomst { reden: Reden; stap: number; nieuw: number; gelezen: Record<string, string>; begon: number; duur: number; waar: Rij["waar"]; door: "zelf" | "vanzelf" }

export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(WEBTAKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Webtaken kunnen zodra alle dataservers de nieuwste versie draaien." : null);
export const rij = (id: string) => db.prepare("SELECT * FROM webtaken WHERE id = ?").get(id) as Rij | undefined;
export function mijn(me: number, id: string): Rij { const r = rij(id); if (!r || r.user_id !== me) throw fail(404, "Deze taak staat er niet meer"); return r; }
export const stappenVan = (r: Rij) => JSON.parse(r.stappen) as Stap[];
export const vandaag = (me: number, nu = Date.now()) => today(instellingen(me).tz, nu);

// ───────── Wanneer ─────────

const als = (r: Rij) => (r.schema ? { soort: "tijd" as const, ...(JSON.parse(r.schema) as Schema) } : null);
export const volgende = (r: Rij, nu = Date.now()) => { const a = als(r); return a && moment(a, nu, instellingen(r.user_id).tz, 1); };
/** Moet deze taak nu lopen? Een storing proberen we na een uur nog eens, hooguit drie keer. Heeft hij jou nodig, dan pas weer op het volgende moment. */
export function aanDeBeurt(r: Rij, nu = Date.now()): boolean {
  const a = als(r); if (!a || r.stappen === "[]") return false;
  const m = moment(a, nu, instellingen(r.user_id).tz, -1); if (m < r.gewijzigd || (r.gelukt ?? 0) >= m) return false;
  if ((r.geprobeerd ?? 0) < m) return true; return !!r.reden && !ZELF.has(r.reden) && r.mis < 3 && r.geprobeerd! < nu - UUR;
}
/** Een taak die iets verstuurt of wijzigt, loopt nooit zonder dat jij erbij bent. */
export const vraagtJa = (r: Rij) => stappenVan(r).some((s) => "vraag" in s && s.vraag);

// ───────── Ingelogd blijven ─────────

const sleutel = () => crypto.createHash("sha256").update(`webtaken:${config.sessionSecret}`).digest(), bij = (me: number, site: string) => `webtaak:${me}:${site}`;
export function bewaarSessie(me: number, adres: string, s: Sessie, nu = Date.now()) {
  const site = siteVan(adres), tekst = JSON.stringify(s); if (tekst.length > 1_000_000) return;
  db.prepare("INSERT INTO webtaak_sessies (user_id, site, inhoud, gemaakt, gebruikt) VALUES (?,?,?,?,?) ON CONFLICT(user_id, site) DO UPDATE SET inhoud = excluded.inhoud, gebruikt = excluded.gebruikt").run(me, site, seal(sleutel(), tekst, bij(me, site)).toString("base64"), nu, nu);
}
export function sessieVan(me: number, adres: string): Sessie | null {
  const site = siteVan(adres), t = db.prepare("SELECT inhoud FROM webtaak_sessies WHERE user_id = ? AND site = ?").pluck().get(me, site) as string | undefined;
  try { return t ? JSON.parse(open(sleutel(), Buffer.from(t, "base64"), bij(me, site)).toString()) as Sessie : null; } catch { return null; }
}
export const wisSessie = (me: number, adres: string) => db.prepare("DELETE FROM webtaak_sessies WHERE user_id = ? AND site = ?").run(me, siteVan(adres)).changes > 0;
const ingelogd = (me: number, adres: string) => (db.prepare("SELECT gemaakt FROM webtaak_sessies WHERE user_id = ? AND site = ?").pluck().get(me, siteVan(adres)) as number | undefined) ?? null;
/** Na de laatste taak bij een website hoeft je server daar niet meer ingelogd te zijn. */
export function ruimSessies(me: number) {
  const mag = new Set((db.prepare("SELECT adres FROM webtaken WHERE user_id = ? AND waar = 'server'").pluck().all(me) as string[]).map(siteVan));
  for (const s of db.prepare("SELECT site FROM webtaak_sessies WHERE user_id = ?").pluck().all(me) as string[]) if (!mag.has(s)) db.prepare("DELETE FROM webtaak_sessies WHERE user_id = ? AND site = ?").run(me, s);
}

// ───────── Wat eruit komt ─────────

export const MAX_BESTAND = 50 * 1024 ** 2;
const mapVan = (r: Rij) => (r.map === "@inkoop" ? adminMap(r.user_id, ["Binnen"]) : mapVoor(r.user_id, r.map ? stukken(r.map).map(cleanName) : ["Webtaken", cleanName(r.naam.replace(/[/\\]/g, "-"))]));
/** Een opgehaald bestand naar Bestanden. Hetzelfde bestand komt er maar één keer; dan geeft dit false. */
export async function legNeer(r: Rij, b: Opgehaald): Promise<boolean> {
  const sha256 = await new Promise<string>((ok, mis) => { const h = crypto.createHash("sha256"); fs.createReadStream(b.pad).on("error", mis).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))); });
  if (db.prepare("SELECT 1 FROM webtaak_bestanden WHERE user_id = ? AND taak_id = ? AND sha256 = ?").get(r.user_id, r.id, sha256)) return false;
  let naam = "bestand"; try { naam = cleanName(path.basename(b.naam.replace(/[\\\p{C}]/gu, "")).slice(-150)); } catch { /* dan deze */ }
  const map = mapVan(r), dir = uploadDir(), tmp = path.join(dir, "0"), plek = reserveSpace(r.user_id, b.grootte); let id: number;
  try { fs.copyFileSync(b.pad, tmp); id = addFile(tmp, { owner: r.user_id, parent: map, name: freeName(r.user_id, map, naam), size: b.grootte, sha256, buiten: true }).file.id; } finally { plek(); fs.rmSync(dir, { recursive: true, force: true }); }
  db.prepare("INSERT OR IGNORE INTO webtaak_bestanden (user_id, taak_id, sha256, file_id, gemaakt) VALUES (?,?,?,?,?)").run(r.user_id, r.id, sha256, id, Date.now()); return true;
}
const BEWAAR_KEREN = 400;
export function klaar(r: Rij, u: Uitkomst) {
  const nu = u.begon + u.duur, was = r.reden;
  db.transaction(() => {
    db.prepare("INSERT INTO webtaak_keren (id,taak_id,user_id,begon,duur,waar,door,reden,stap,nieuw,gelezen) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), r.id, r.user_id, u.begon, u.duur, u.waar, u.door, u.reden, u.stap, u.nieuw, JSON.stringify(u.gelezen));
    db.prepare("UPDATE webtaken SET geprobeerd = ?, gelukt = CASE WHEN ? = '' THEN ? ELSE gelukt END, reden = ?, stap = ?, mis = CASE WHEN ? = '' THEN 0 ELSE mis + 1 END WHERE id = ?").run(nu, u.reden, nu, u.reden, u.stap, u.reden, r.id);
    db.prepare("DELETE FROM webtaak_keren WHERE taak_id = ? AND id NOT IN (SELECT id FROM webtaak_keren WHERE taak_id = ? ORDER BY begon DESC LIMIT ?)").run(r.id, r.id, BEWAAR_KEREN);
  })();
  if (u.reden && u.door === "vanzelf" && was !== u.reden && ZELF.has(u.reden)) meld(r.user_id, "webtaken.hulp", { titel: vertaalBericht(taalVoor(r.user_id), "Een webtaak heeft je nodig"), tekst: r.naam, link: `deel/${DEEL}/${r.id}`, sleutel: `webtaak:${r.id}:${vandaag(r.user_id, nu)}`, vertaald: true });
}
interface Keer { begon: number; duur: number; waar: string; door: string; reden: string; stap: number; nieuw: number; gelezen: string }
export const keren = (id: string, n = 10) => (db.prepare("SELECT begon, duur, waar, door, reden, stap, nieuw, gelezen FROM webtaak_keren WHERE taak_id = ? ORDER BY begon DESC LIMIT ?").all(id, n) as Keer[]).map((k) => ({ ...k, gelezen: JSON.parse(k.gelezen) as Record<string, string> }));

/** Zoals het scherm en de telefoon een taak zien. */
export const kort = (r: Rij, nu = Date.now()) => ({ id: r.id, naam: r.naam, adres: r.adres, waar: r.waar, breed: !!r.breed, aantal: stappenVan(r).length, schema: r.schema ? JSON.parse(r.schema) as Schema : null, map: r.map, geprobeerd: r.geprobeerd, gelukt: r.gelukt, reden: r.reden, stap: r.stap, zelf: ZELF.has(r.reden),
  volgende: volgende(r, nu), beurt: aanDeBeurt(r, nu), vraagtJa: vraagtJa(r), ingelogd: r.waar === "server" ? ingelogd(r.user_id, r.adres) : null });
