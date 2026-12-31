/**
 * Google Drive, OneDrive of andere opslag bijhouden: eenrichting, van die dienst naar je cloud. Aanmelden gaat via Koppelingen. Hoe we elke
 * dienst lezen staat in google.ts, onedrive.ts, dropbox.ts en webdav.ts (lezer.ts zegt wat zo'n lezer moet kunnen). Hieronder staat Google; voor de
 * andere geldt hetzelfde.
 *
 * Of iemand laat alles daar staan en ziet het hier alleen (elders.ts). Dan houden we de lijst wel bij, maar halen we niets op.
 *
 * Eerst zetten we alles wat er in Drive staat op een rij (alleen namen en datums, gdrive_ding). Daarna bepaalt de keuze (keuze.ts) wat er
 * meekomt, en halen we dat op. Na die eerste keer vragen we alleen nog wat er veranderde.
 *
 * Wat we doen als het aan twee kanten verandert. Er raakt nooit stil iets kwijt:
 *  - Weggegooid in Google: het blijft hier staan.
 *  - Weggegooid hier: we halen het niet opnieuw op, tot iemand daarom vraagt (`terughalen`).
 *  - Gewijzigd in Google: komt ervoor in de plaats; de vorige inhoud blijft bij Oude versies.
 *  - Aan beide kanten gewijzigd: de versie van Google komt ernaast te staan, met "(Google)" in de naam.
 *  - Hernoemd of verplaatst in Google: hier ook, behalve als het hier zelf al een andere plek kreeg.
 *  - Al binnen via Takeout: herkend aan de inhoud, of bij documenten van Google aan de plek en de datum. Dat komt niet dubbel.
 */
import fs from "node:fs";
import path from "node:path";
import { addFile, change, childByName, createFolder, freeName, pathOf, uploadDir } from "../bestanden/store.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { bestandErbij } from "../delen/erbij.js";
import { adem, zwaarRonde } from "../druk.js";
import { alOud } from "../opslag/gebruik.js";
import { FUNCTIE } from "../opslag/opties.js";
import { netteNaam } from "../import/bestanden.js";
import { koppeling } from "../koppelingen/index.js";
import { eisServersStraks, ServerVol } from "../krapste.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort, type Rij } from "../meldingen/soorten.js";
import { doetMee } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { spoolUpload, storageFull } from "../work.js";
import { alleLezers, bijAanmelden, familie, Later, lezer, Verlopen, type DriveDing, type Lezer, type Lijst } from "./lezer.js";
import { alsBestand, kiezer, leesKeuze, MAP, type Ding as KeuzeDing } from "./keuze.js";
import type { Koppeling } from "../koppelingen/basis.js";
import { blocked as bestandenDicht, getFile, type FileRow } from "../bestanden/basis.js";

const MIN = 60_000, UUR = 60 * MIN;
/** Zo vaak kijken we of er iets veranderde (als de dienst niets anders zegt), en zo lang mag één account door voordat een ander aan de beurt is. */
const ELKE = 10 * MIN, BEURT = 4 * MIN;
export const elke = (b: Pick<Bron, "dienst" | "token">) => lezerVan(b).elke?.(b.token) ?? ELKE;

registreerVertrek({ id: "gdrive", naam: "Google Drive, OneDrive en andere opslag bijhouden", eigen: true, tabellen: ["gdrive_ding", "gdrive_bron", "gdrive_bekeken", "gdrive_elders"] });
/** Is het klaar, of staat het stil? De sleutel van de melding zegt welke van de twee. */
const isKlaar = (m: Rij) => !!m.sleutel?.endsWith(":compleet");
const bronDoen = (m: Rij) => (isKlaar(m) ? ["Je hoeft niets te doen. Kijk in Bestanden of alles er is."] : ["Lees hierboven wat er in de weg zit en los dat op.", "Daarna gaat het vanzelf verder. Je hoeft niets opnieuw te starten."]);
const bronNu = (m: Rij) => { const b = isKlaar(m) ? null : bron(m.sleutel?.split(":")[1] ?? ""); return !b ? null : b.fout ? { klaar: false, tekst: b.fout } : { klaar: true, tekst: "Het loopt weer." }; };
registreerSoort({ id: "cloud.googledrive", onderdeel: "cloud", naam: "Google Drive bijhouden", uitleg: "Als alles voor het eerst binnen is, of als het niet verder kan.",
  doen: bronDoen, knop: "Naar Google Drive", nu: bronNu });
registreerSoort({ id: "cloud.onedrive", onderdeel: "cloud", naam: "OneDrive bijhouden", uitleg: "Als alles voor het eerst binnen is, of als het niet verder kan.",
  doen: bronDoen, knop: "Naar OneDrive", nu: bronNu });
registreerSoort({ id: "cloud.opslagdienst", onderdeel: "cloud", naam: "Andere opslag bijhouden", uitleg: "Als alles voor het eerst binnen is, of als het niet verder kan.",
  doen: bronDoen, knop: "Naar je opslag", nu: bronNu });

/** Pas als alle servers dit kennen: een oudere zou de keuze niet zien. */
export const ELDERS_FEATURE = "elders-v1";
export interface Bron {
  /** 1 = alles blijft bij de dienst staan. `aan` is dan 0, zodat ook een oudere versie niets gaat ophalen. */
  laten: number;
  koppeling_id: string; user_id: number; mapnaam: string; map_id: number | null; keuze: string; aan: number; wortel: string | null; fase: "lijst" | "bij";
  /** De dienst van de koppeling: google-drive, google-drive-gedeeld, onedrive of een uit webdav.ts. */
  dienst: string;
  blad: string | null; token: string | null; pas: number; rekenen: number; gekeken: number | null; compleet: number | null; wacht: number; fout: string | null; gemaakt: number;
}
export interface Ding extends KeuzeDing {
  koppeling_id: string; user_id: number; sha: string | null; versie: string; pas: number; mee: number; reden: string; file_id: number | null;
  gezet_sha: string | null; gezet_ouder: number | null; gezet_naam: string | null; verplaatst: number; hier: "" | "weg" | "anders"; mis: string | null; keer: number; opnieuw: number;
}

export function lezerVan(b: Pick<Bron, "dienst">): Lezer { const l = lezer(b.dienst); if (!l) throw new Error(`Onbekende dienst: ${b.dienst}`); return l; }
export function blocked(dienst = "google-drive"): string | null {
  const l = lezerVan({ dienst });
  return bestandenDicht() ?? (runtime.featureMissing(l.functie) ? `Je servers worden nog bijgewerkt. ${l.naam} bijhouden kan zodra alle dataservers de nieuwste versie draaien.` : null);
}
export const LATEN = "b.koppeling_id IN (SELECT koppeling_id FROM gdrive_elders)";
const BRON = `SELECT b.*, k.dienst, ${LATEN} AS laten FROM gdrive_bron b JOIN koppelingen k ON k.id = b.koppeling_id`;
/** Weg zodra de koppeling weg is. */
export const bron = (id: string) => db.prepare(`${BRON} WHERE b.koppeling_id = ?`).get(id) as Bron | undefined;
const zetBron = (id: string, v: Partial<Bron>) => { const n = Object.keys(v); db.prepare(`UPDATE gdrive_bron SET ${n.map((x) => `${x} = ?`).join(", ")} WHERE koppeling_id = ?`).run(...Object.values(v), id); };
const zetDing = (d: Ding, v: Partial<Ding>) => { const n = Object.keys(v); db.prepare(`UPDATE gdrive_ding SET ${n.map((x) => `${x} = ?`).join(", ")} WHERE koppeling_id = ? AND drive_id = ?`).run(...Object.values(v), d.koppeling_id, d.drive_id); Object.assign(d, v); };
export const dingVan = (id: string, drive: string) => db.prepare("SELECT * FROM gdrive_ding WHERE koppeling_id = ? AND drive_id = ?").get(id, drive) as Ding | undefined;

/** Na het aanmelden: alvast kijken wat er is. Ophalen begint pas als iemand het aanzet. */
bijAanmelden.klaar = (userId, id) => {
  const { dienst, naam } = db.prepare("SELECT dienst, naam FROM koppelingen WHERE id = ?").get(id) as { dienst: string; naam: string }; if (blocked(dienst)) return;
  const { naam: heet, zin } = lezerVan({ dienst }), map = zin ? netteNaam(naam.split(", ")[0]) : heet, eerste = !db.prepare(`${BRON} WHERE b.user_id = ? AND b.koppeling_id <> ? AND k.dienst IN (SELECT value FROM json_each(?))`).get(userId, id, JSON.stringify(familie(dienst).filter((d) => lezer(d)!.naam === heet))), adres = naam.split(", ").slice(1).join(", ");
  db.prepare("INSERT INTO gdrive_bron (koppeling_id, user_id, mapnaam, gemaakt) VALUES (?,?,?,?) ON CONFLICT(koppeling_id) DO UPDATE SET wacht = 0, fout = NULL, gekeken = NULL")
    .run(id, userId, eerste || !adres ? map : netteNaam(`${map} ${adres}`), Date.now());
  gauw();
};
/** Aanzetten zonder scherm (src/bedrijfover): in deze map, of in de map met de naam die klaarstaat. Mapkeuze en soorten staan dan op alles. */
export function zetAan(id: string, map?: number) {
  const b = bron(id); if (!b) return;
  const er = childByName(b.user_id, null, b.mapnaam);
  zetBron(id, { aan: 1, rekenen: 1, map_id: map ?? (er?.is_folder ? er : createFolder(b.user_id, null, freeName(b.user_id, null, b.mapnaam, true))).id }); gauw();
}
export const zetUit = (id: string) => { if (bron(id)?.aan) zetBron(id, { aan: 0 }); };
/** Kijk zo snel mogelijk nog een keer, ook naar wat eerder niet lukte. */
export function kijkOpnieuw(id: string) {
  db.prepare("UPDATE gdrive_ding SET opnieuw = 0 WHERE koppeling_id = ? AND opnieuw > 0").run(id); zetBron(id, { gekeken: 0, wacht: 0 }); gauw();
}
/** Alles binnen sinds `na`, op wat na zes keer nog niet lukte na? */
export function helemaalBinnen(id: string, na: number): boolean {
  const b = bron(id); if (!b?.aan) return true;
  return b.fase === "bij" && !b.rekenen && (b.gekeken ?? 0) >= na && !db.prepare(`SELECT 1 FROM gdrive_ding WHERE ${TE_DOEN} AND keer < 6 LIMIT 1`).get(id);
}
/** Niet wachten op de volgende ronde. */
export function gauw() { setTimeout(() => void gdriveRonde().catch((e) => console.error("bron bijhouden:", (e as Error).message)), 50).unref(); }

// ───────── Op een rij zetten ─────────

const datum = (s?: string) => { const t = Date.parse(s ?? ""); return t > 0 ? t : 0; };
function bewaar(b: Bron, dingen: DriveDing[]) {
  const zet = db.prepare(`INSERT INTO gdrive_ding (koppeling_id, drive_id, user_id, ouder, naam, soort, is_map, grootte, gewijzigd, sha, versie, dicht, pas) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(koppeling_id, drive_id) DO UPDATE SET
      verplaatst = CASE WHEN file_id IS NOT NULL AND (naam <> excluded.naam OR ouder IS NOT excluded.ouder) THEN 1 ELSE verplaatst END,
      keer = CASE WHEN versie <> excluded.versie THEN 0 ELSE keer END, opnieuw = CASE WHEN versie <> excluded.versie THEN 0 ELSE opnieuw END, mis = CASE WHEN versie <> excluded.versie THEN NULL ELSE mis END,
      ouder = excluded.ouder, naam = excluded.naam, soort = excluded.soort, grootte = excluded.grootte, gewijzigd = excluded.gewijzigd, sha = excluded.sha, versie = excluded.versie, dicht = excluded.dicht, pas = excluded.pas, weg = 0`);
  db.transaction(() => { for (const d of dingen) zet.run(b.koppeling_id, d.id, b.user_id, d.parents?.[0] ?? null, d.name, d.mimeType, d.mimeType === MAP ? 1 : 0, Number(d.size) || 0, datum(d.modifiedTime), d.sha256Checksum?.toLowerCase() ?? null, d.versie ?? d.sha256Checksum?.toLowerCase() ?? d.modifiedTime ?? "", d.capabilities?.canDownload === false ? 1 : 0, b.pas); })();
  if (runtime.featureMissing(FUNCTIE)) return;
  const kijk = db.prepare("INSERT INTO gdrive_bekeken (koppeling_id, drive_id, user_id, at) VALUES (?,?,?,?) ON CONFLICT(koppeling_id, drive_id) DO UPDATE SET at = excluded.at WHERE at <> excluded.at");
  db.transaction(() => { for (const d of dingen) if (d.viewedByMeTime && d.mimeType !== MAP) kijk.run(b.koppeling_id, d.id, b.user_id, datum(d.viewedByMeTime)); })();
}

async function leesLijst(b: Bron, k: Koppeling, tot: number): Promise<boolean> {
  // Eerst onthouden waar we nu zijn: wat er tijdens het lezen verandert, komt daarna alsnog langs.
  const l = lezerVan(b);
  if (!b.token || !b.wortel) { const v = { token: await l.beginToken(k), wortel: await l.wortel(k) }; zetBron(b.koppeling_id, v); Object.assign(b, v); }
  for (;;) {
    let r; try { r = await l.lijst(k, b.blad); } catch (e) {
      if (!(e instanceof Verlopen)) throw e;
      const v = { blad: null, token: null, pas: b.pas + 1 }; zetBron(b.koppeling_id, v); Object.assign(b, v); return false;
    }
    if (!bron(b.koppeling_id)) return false; // intussen ontkoppeld
    bewaar(b, r.dingen);
    if (!r.blad) {
      // Wat we in deze hele lijst niet meer zagen, is in Google weg.
      db.prepare("UPDATE gdrive_ding SET weg = 1 WHERE koppeling_id = ? AND pas < ?").run(b.koppeling_id, b.pas);
      const v = { fase: "bij", blad: null, rekenen: 1, gekeken: Date.now() } as const; zetBron(b.koppeling_id, v); Object.assign(b, v); return true;
    }
    zetBron(b.koppeling_id, { blad: r.blad }); b.blad = r.blad;
    await adem(); if (Date.now() > tot) return false;
  }
}

/** Een map die nieuw is of terugkomt uit de prullenbak: Google meldt niet altijd apart wat erin zit. */
async function leesMap(b: Bron, k: Koppeling, id: string) {
  const mappen = [id], gezien = new Set(mappen);
  for (let m = mappen.pop(); m; m = mappen.pop()) {
    let blad: string | null = null;
    do {
      const r: Lijst = await lezerVan(b).lijst(k, blad, { in: m }); blad = r.blad; bewaar(b, r.dingen);
      for (const d of r.dingen) if (d.mimeType === MAP && !gezien.has(d.id)) { gezien.add(d.id); mappen.push(d.id); }
      await adem();
    } while (blad);
  }
}
/** Weggegooid en meteen opnieuw neergezet: bij de dienst een nieuw nummer, hier hetzelfde bestand of dezelfde map. */
function hernummer(b: Bron, paren: [was: string, nu: string][]) {
  const zet = db.prepare("UPDATE OR IGNORE gdrive_ding SET drive_id = ? WHERE koppeling_id = ? AND drive_id = ?"), onder = db.prepare("UPDATE gdrive_ding SET ouder = ? WHERE koppeling_id = ? AND ouder = ?");
  db.transaction(() => {
    const nieuw = new Map(paren), nr = (id: string) => nieuw.get(id) ?? id, k = leesKeuze(b.keuze);
    for (const [was, nu] of paren) if (zet.run(nu, b.koppeling_id, was).changes) onder.run(nu, b.koppeling_id, was);
    // Wie juist deze map aan- of uitzette, bedoelt nu de nieuwe.
    if (k.mappen.some((m) => nieuw.has(m.id) || m.ouders.some((o) => nieuw.has(o)))) { b.keuze = JSON.stringify({ ...k, mappen: k.mappen.map((m) => ({ ...m, id: nr(m.id), ouders: m.ouders.map(nr) })) }); zetBron(b.koppeling_id, { keuze: b.keuze }); }
  })();
}
async function leesVeranderd(b: Bron, k: Koppeling, tot: number) {
  const l = lezerVan(b), alles = !b.gekeken;
  for (;;) {
    const r = await l.veranderd(k, b.token!, { alles }), nieuweMappen: string[] = [], weg: string[] = [], er: DriveDing[] = [], anderNummer: [was: string, nu: string][] = [];
    if (!bron(b.koppeling_id)) return;
    for (const v of r.lijst) {
      if (!v.fileId) continue;
      if (v.removed || !v.file || v.file.trashed) { weg.push(v.fileId); continue; }
      if (v.file.mimeType === MAP && !l.mappenZelf) { const was = dingVan(b.koppeling_id, v.fileId); if (!was || was.weg) nieuweMappen.push(v.fileId); }
      er.push(v.file); if (v.was) anderNummer.push([v.was, v.fileId]);
    }
    if (anderNummer.length) hernummer(b, anderNummer);
    for (const m of nieuweMappen) await leesMap(b, k, m);
    bewaar(b, er);
    const zetWeg = db.prepare("UPDATE gdrive_ding SET weg = 1 WHERE koppeling_id = ? AND drive_id = ?");
    const token = r.verder ?? r.volgende ?? b.token!;
    db.transaction(() => { for (const id of weg) zetWeg.run(b.koppeling_id, id); zetBron(b.koppeling_id, { token, ...(r.lijst.length ? { rekenen: 1 } : {}) }); })();
    b.token = token; if (r.lijst.length) b.rekenen = 1;
    if (!r.verder) break;
    await adem(); if (Date.now() > tot) return; // de volgende beurt verder
  }
  zetBron(b.koppeling_id, { gekeken: Date.now() });
}

/** Bepaalt opnieuw wat er meekomt. Alleen wat verandert wordt geschreven. */
export async function reken(id: string) {
  const b = bron(id); if (!b?.wortel) return;
  zetBron(id, { rekenen: 0 }); // eerst: verandert de keuze intussen weer, dan komt er nog een ronde
  const alle = new Map((db.prepare("SELECT drive_id, ouder, naam, soort, is_map, grootte, gewijzigd, dicht, weg, gezet, mee, reden FROM gdrive_ding WHERE koppeling_id = ?").all(id) as Ding[]).map((d) => [d.drive_id, d]));
  const kies = kiezer(leesKeuze(b.keuze), b.wortel, (x) => alle.get(x)), zet = db.prepare("UPDATE gdrive_ding SET mee = ?, reden = ? WHERE koppeling_id = ? AND drive_id = ?");
  const anders: Ding[] = []; let n = 0;
  for (const d of alle.values()) { const reden = kies(d), mee = reden ? 0 : 1; if (d.reden !== reden || d.mee !== mee) anders.push({ ...d, reden, mee }); if (++n % 5000 === 0) await adem(); }
  if (b.laten) db.prepare("UPDATE gdrive_elders SET stand = stand + 1 WHERE koppeling_id = ?").run(id);
  for (let i = 0; i < anders.length; i += 2000) { db.transaction(() => { for (const d of anders.slice(i, i + 2000)) zet.run(d.mee, d.reden, id, d.drive_id); })(); await adem(); }
}

// ───────── Neerzetten ─────────

class HierWeg extends Error {}
class DoelWeg extends Error { constructor() { super("De map waar alles in komt is weggegooid. Haal hem terug uit de prullenbak, of kies een nieuwe map."); } }
const leeft = (id: number | null) => { const f = id === null ? undefined : getFile(id); return f && !f.deleted_at ? f : undefined; };
const bezet = (id: number) => !!db.prepare("SELECT 1 FROM gdrive_ding WHERE file_id = ?").get(id);
/** Takeout maakt van sommige tekens in een naam een streepje. */
const namen = (naam: string) => [...new Set([netteNaam(naam), netteNaam(naam.replace(/[<>:"/\\|?*&%'#~]/g, "_"))])];
/** Dropbox zet achter een document van Google of Paper waar het vandaan komt; hier hoort er het achtervoegsel van het echte bestand. */
export const naamVan = (d: Pick<Ding, "naam" | "soort">) => { const ext = alsBestand(d.soort)?.[1] ?? "", naam = ext ? d.naam.replace(/\.(?:papert?|gdoc|gsheet|gslides)$/i, "") || d.naam : d.naam; return naam.toLowerCase().endsWith(ext) ? naam : naam + ext; };

/** De map hier die bij een map in Drive hoort. Bestaat hij nog niet, dan maken we hem. */
function mapVoor(b: Bron, id: string | null, diep = 0): number {
  if (id === b.wortel) { if (!leeft(b.map_id)?.is_folder) throw new DoelWeg(); return b.map_id!; }
  const d = id && diep < 100 ? dingVan(b.koppeling_id, id) : undefined; if (!d) throw new Error("De map van dit bestand is niet gevonden");
  if (d.file_id !== null) { if (!leeft(d.file_id)) throw new HierWeg(); return d.file_id; }
  const ouder = mapVoor(b, d.ouder, diep + 1), er = namen(d.naam).map((n) => childByName(b.user_id, ouder, n)).find((f) => f?.is_folder && !bezet(f.id));
  const f = er ?? createFolder(b.user_id, ouder, freeName(b.user_id, ouder, netteNaam(d.naam), true));
  zetDing(d, { file_id: f.id, gezet_ouder: f.parent_id, gezet_naam: f.name, verplaatst: 0 });
  return f.id;
}

/** In Google hernoemd of verplaatst. Staat het hier nog waar wij het zetten, dan gaat het mee. */
function verplaats(b: Bron, d: Ding) {
  const f = leeft(d.file_id);
  if (f && f.parent_id === d.gezet_ouder && f.name === d.gezet_naam) {
    const ouder = mapVoor(b, d.ouder), naam = netteNaam(naamVan(d)), { merk } = lezerVan(b), kaal = d.gezet_naam?.includes(` (${merk})`) ? naastNaam(naam, merk) : naam;
    const na = f.parent_id === ouder && f.name === kaal ? f : change(f, { parent: ouder, name: freeName(b.user_id, ouder, kaal, !!f.is_folder, f.id) });
    zetDing(d, { gezet_ouder: na.parent_id, gezet_naam: na.name });
  }
  zetDing(d, { verplaatst: 0 });
}
const naastNaam = (naam: string, merk: string) => { const ext = path.extname(naam), begin = naam.slice(0, naam.length - ext.length); return begin.endsWith(` (${merk})`) ? naam : `${begin} (${merk})${ext}`; };
const klaar = (d: Ding, f: FileRow, hier: Ding["hier"] = d.hier, sha = f.sha256) => zetDing(d, { file_id: f.id, gezet: d.versie, gezet_sha: sha, gezet_ouder: f.parent_id, gezet_naam: f.name, verplaatst: 0, hier, mis: null, keer: 0, opnieuw: 0 });

/** Staat dit er al, bijvoorbeeld via Takeout? Dan hoeven we het niet nog eens op te halen. */
function herken(b: Bron, d: Ding, ouder: number): boolean {
  if (d.sha) {
    const gelijk = (db.prepare("SELECT * FROM files WHERE user_id = ? AND sha256 = ? AND is_folder = 0 AND deleted_at IS NULL").all(b.user_id, d.sha) as FileRow[]).filter((f) => !bezet(f.id)), heet = new Set(namen(d.naam));
    const f = gelijk.find((x) => x.parent_id === ouder && heet.has(x.name)) ?? gelijk.find((x) => x.parent_id === ouder) ?? gelijk.find((x) => heet.has(x.name) && pathOf(db, x.parent_id).some((m) => m.id === b.map_id));
    if (f) { klaar(d, f, ""); return true; }
  }
  // Zonder export kan een andere inhoud op dezelfde plek van alles zijn. Dan halen we het op en vergelijken we echt.
  const er = lezerVan(b).export ? zelfdePlek(b, d, ouder) : undefined; if (!er) return false;
  // Via Takeout gekomen nadat het in Google voor het laatst veranderde, en daarna hier bewerkt: die van hier is de nieuwste.
  if (er.updated > er.created && er.created >= d.gewijzigd) { klaar(d, er, "anders", ""); return true; }
  // Van een document van Google zelf is de inhoud bij elke export net anders. Dan kijken we naar de datum (die is in een zip op twee seconden nauwkeurig).
  if (!d.sha && er.updated >= d.gewijzigd - 2000) { klaar(d, er, ""); return true; }
  return false;
}
const zelfdePlek = (b: Bron, d: Ding, ouder: number) => namen(naamVan(d)).map((n) => childByName(b.user_id, ouder, n)).find((f): f is FileRow => !!f && !f.is_folder && !bezet(f.id));

/** Wanneer het daar voor het laatst is geopend of gewijzigd. */
const laatstOpen = (d: Ding) => Math.max(d.gewijzigd, runtime.featureMissing(FUNCTIE) ? 0 : (db.prepare("SELECT at FROM gdrive_bekeken WHERE koppeling_id = ? AND drive_id = ?").pluck().get(d.koppeling_id, d.drive_id) as number | undefined) ?? 0);

/** Eén bestand bijwerken. Zonder `gezet_sha` was het hier al bewerkt; dan komt een nieuwe versie van Google er altijd naast. */
async function haal(b: Bron, k: Koppeling, d: Ding, tmp: string) {
  if (d.file_id !== null && !leeft(d.file_id)) throw new HierWeg();
  if (d.verplaatst) verplaats(b, d);
  if (d.gezet === d.versie) return;
  const ouder = d.file_id === null ? mapVoor(b, d.ouder) : null;
  if (ouder !== null && herken(b, d, ouder)) return;
  await eisServersStraks(b.user_id, d.grootte); // elke server bewaart dit
  try {
    const { size, sha256, release } = await spoolUpload((await lezerVan(b).inhoud(k, d)).inhoud, tmp, b.user_id, { rij: "gdrive", voor: "oud" });
    try {
      if (d.sha && d.sha !== sha256) throw new Error("Het bestand kwam niet heel aan");
      if (!bron(b.koppeling_id)) return; // intussen ontkoppeld
      const er = d.file_id !== null ? leeft(d.file_id) : zelfdePlek(b, d, ouder!); if (d.file_id !== null && !er) throw new HierWeg();
      const doel = { owner: b.user_id, size, sha256, updated: d.gewijzigd || undefined };
      if (er && er.sha256 === sha256) return klaar(d, er);
      // Niet meer wat wij neerzetten, of iets wat hier al stond en nieuwer is: dat blijft staan en die van Google komt ernaast.
      const hierAnders = er && (d.file_id !== null ? er.sha256 !== d.gezet_sha : er.updated > er.created || er.updated >= d.gewijzigd);
      if (er && !hierAnders) {
        const r = addFile(tmp, { ...doel, parent: er.parent_id, name: er.name }, true);
        // Zo weet ook een import van Takeout dat er hier niets aan gewijzigd is.
        db.prepare("UPDATE files SET created = ? WHERE id = ?").run(Math.max(Date.now(), r.file.updated), r.file.id);
        alOud(r.file.path, laatstOpen(d)); return klaar(d, r.file);
      }
      const plek = er ? er.parent_id : ouder, naam = er ? naastNaam(er.name, lezerVan(b).merk) : netteNaam(naamVan(d)), r = addFile(tmp, { ...doel, parent: plek, name: freeName(b.user_id, plek, naam) });
      bestandErbij(r.file.id, b.user_id); alOud(r.file.path, laatstOpen(d)); klaar(d, r.file, er ? "anders" : "");
    } finally { release(); }
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** Hier weggegooid: gezien bij het bijwerken, of het bestand is er gewoon niet meer. */
export const HIER_WEG = "(hier = 'weg' OR (file_id IS NOT NULL AND file_id NOT IN (SELECT id FROM files WHERE deleted_at IS NULL)))";
const TE_DOEN = "koppeling_id = ? AND mee = 1 AND is_map = 0 AND hier <> 'weg' AND (gezet IS NULL OR gezet <> versie OR verplaatst = 1)";
/** Hoeveel bestanden nog moeten komen, over alle koppelingen die aan staan; voor het scherm Op de achtergrond. */
export const bestandenTeHalen = () => db.prepare(`SELECT COUNT(*) FROM gdrive_ding WHERE ${TE_DOEN.replace("= ?", "IN (SELECT koppeling_id FROM gdrive_bron WHERE aan = 1)")}`).pluck().get() as number;
export const teDoen = (id: string, nu = Date.now()) => !!db.prepare(`SELECT 1 FROM gdrive_ding WHERE ${TE_DOEN} AND opnieuw <= ? LIMIT 1`).get(id, nu);

async function haalOp(b: Bron, k: Koppeling, tot: number) {
  const dir = uploadDir(), nu = Date.now();
  try {
    for (const m of db.prepare("SELECT * FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 1 AND verplaatst = 1 AND mee = 1").all(b.koppeling_id) as Ding[]) {
      try { verplaats(b, m); } catch (e) { if (isNotLeader(e) || e instanceof DoelWeg) throw e; zetDing(m, { verplaatst: 0 }); }
    }
    for (;;) {
      const lijst = db.prepare(`SELECT * FROM gdrive_ding WHERE ${TE_DOEN} AND opnieuw <= ? ORDER BY gewijzigd DESC LIMIT 100`).all(b.koppeling_id, nu) as Ding[];
      if (!lijst.length) return;
      for (const d of lijst) {
        await adem();
        const nuBron = bron(b.koppeling_id); if (!nuBron?.aan || nuBron.rekenen || Date.now() > tot || !runtime.isLeader()) return;
        try { await haal(b, k, d, path.join(dir, "bestand")); } catch (e) {
          if (isNotLeader(e) || e instanceof DoelWeg || e instanceof Later || storageFull(e) || [401, 503].includes((e as { statusCode?: number }).statusCode ?? 0)) throw e;
          if (e instanceof HierWeg) { zetDing(d, { hier: "weg" }); continue; }
          // Dit ligt aan dit ene bestand: steeds langer wachten en intussen door met de rest.
          const zin = (e as { statusCode?: number }).statusCode ? (e as Error).message : "Het ophalen brak af. We proberen het vanzelf opnieuw.";
          if (!(e as { statusCode?: number }).statusCode) console.error("bron bijhouden:", (e as { code?: string }).code ?? (e as Error).name);
          zetDing(d, { mis: zin, keer: d.keer + 1, opnieuw: Date.now() + Math.min(24 * UUR, ELKE * 2 ** d.keer) });
        }
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ───────── De ronde ─────────

const importLoopt = (user: number) => !!db.prepare("SELECT 1 FROM import_jobs WHERE user_id = ? AND status IN ('queued','running')").get(user);
/** Aan de beurt: er is nog iets te lezen of te halen, of het is tijd om te kijken. */
const aanDeBeurt = (b: Bron, nu: number) => b.wacht <= nu && (b.fase === "lijst" || !!b.rekenen || moetKijken(b, nu) || (!!b.aan && teDoen(b.koppeling_id, nu)));
const moetKijken = (b: Bron, nu: number) => (!!b.aan || !!b.laten) && (nu - (b.gekeken ?? 0) >= elke(b) || gevraagd.has(b.koppeling_id));
/** Iemand kijkt nu naar deze bron. */
const gevraagd = new Set<string>();
/** Wat iemand op het scherm heeft moet kloppen: kijk meteen even, als dat bij deze dienst één kleine vraag is en het niet net al gebeurde. */
export function kijkEven(b: Bron) {
  if (b.fase !== "bij" || b.fout || elke(b) > ELKE || Date.now() - (b.gekeken ?? 0) < MIN) return;
  gevraagd.add(b.koppeling_id); gauw();
}

/** Kijk nu meteen, ook al is het nog geen tijd of ging het net mis. Klaar als de lijst klopt met wat daar staat. */
export async function kijkNu(id: string) {
  zetBron(id, { wacht: 0 }); gevraagd.add(id);
  const b = bron(id); if (b?.fase === "lijst") return gauw(); // alles op een rij zetten kan lang duren: dat gaat om de beurt
  if (b && runtime.isLeader()) await eenBron(b).catch((e) => console.error("bron bijhouden:", (e as Error).message));
}
/** Een bron tegelijk maar één keer: twee keer door elkaar zou de lijst in de war maken. */
const aanHet = new Map<string, Promise<void>>();
async function eenBron(b: Bron) {
  const id = b.koppeling_id, was = aanHet.get(id), p: Promise<void> = (async () => { await was?.catch(() => {}); const nu = bron(id); if (nu) await werkAan(nu); })().finally(() => { if (aanHet.get(id) === p) aanHet.delete(id); });
  aanHet.set(id, p); return p;
}
async function werkAan(b: Bron) {
  const tot = Date.now() + BEURT, id = b.koppeling_id, wie = lezerVan(b);
  try {
    const k = koppeling(b.user_id, id);
    if (b.fase === "lijst" && !await leesLijst(b, k, tot)) return;
    if (moetKijken(b, Date.now())) {
      gevraagd.delete(id); await leesVeranderd(b, k, tot);
      // Hier teruggehaald uit de prullenbak: dan houden we het weer bij.
      db.prepare(`UPDATE gdrive_ding SET hier = '' WHERE koppeling_id = ? AND hier = 'weg' AND (file_id IN (SELECT id FROM files WHERE deleted_at IS NULL)
        OR (file_id IS NULL AND ouder IN (SELECT m.drive_id FROM gdrive_ding m JOIN files f ON f.id = m.file_id WHERE m.koppeling_id = ? AND f.deleted_at IS NULL)))`).run(id, id);
    }
    if (bron(id)?.rekenen) await reken(id);
    if (b.aan && !importLoopt(b.user_id)) {
      await haalOp(b, k, tot);
      if (!b.compleet && !bron(id)?.rekenen && !teDoen(id)) {
        zetBron(id, { compleet: Date.now() });
        const n = db.prepare("SELECT COUNT(*) FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 0 AND gezet IS NOT NULL").pluck().get(id) as number;
        if (n) meld(b.user_id, wie.soort, { titel: `Je ${wie.zin ?? wie.naam} is binnen`, tekst: "Wat je koos staat nu in Bestanden. Nieuwe en gewijzigde bestanden komen er vanzelf bij.", link: `instellingen/${wie.scherm}`, sleutel: `gdrive:${id}:compleet` });
      }
    }
    if (b.fout) zetBron(id, { fout: null });
  } catch (e) {
    if (isNotLeader(e) || !bron(id)) return;
    if (e instanceof Verlopen) return zetBron(id, { fase: "lijst", blad: null, token: null, pas: b.pas + 1 });
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 401) return zetBron(id, { wacht: Date.now() + ELKE }); // dit staat bij de koppeling zelf, met een melding
    const vol = storageFull(e), stop = vol || e instanceof DoelWeg;
    if (!status && !stop) console.error("bron bijhouden:", (e as { code?: string }).code ?? (e as Error).name);
    const zin = e instanceof ServerVol ? e.message : vol ? "Je opslag is vol. Maak ruimte of kies minder mappen. Daarna gaat het vanzelf verder." : status || stop ? (e as Error).message : "Er ging iets mis. We proberen het vanzelf opnieuw.";
    zetBron(id, { fout: zin, wacht: Date.now() + (e instanceof Later ? e.seconden * 1000 : stop ? UUR : ELKE) });
    if (stop && b.fout !== zin) meld(b.user_id, wie.soort, { titel: `${wie.naam} bijhouden staat stil`, tekst: zin, link: `instellingen/${wie.scherm}`, sleutel: `gdrive:${id}:${Date.now()}` });
  }
}

let loopt: Promise<void> | null = null, nogEens = false;
/** Eén ronde tegelijk. Vraagt iemand er intussen om (een andere keuze, "Nu kijken"), dan komt er meteen nog een achteraan. Klaar is het pas als die ook klaar is. */
export function gdriveRonde(): Promise<void> {
  if (loopt) { nogEens = true; return loopt; }
  return loopt = (async () => { try { do { nogEens = false; await ronde(); } while (nogEens); } finally { loopt = null; } })();
}
async function ronde() {
  const open = alleLezers().filter((d) => !blocked(d)); if (!runtime.isLeader() || !open.length) return;
  // De koppeling is weggehaald: wat al binnen is blijft staan, de rest hebben we niet meer nodig.
  for (const t of ["gdrive_ding", "gdrive_bron", ...(runtime.featureMissing(FUNCTIE) ? [] : ["gdrive_bekeken"]), ...(runtime.featureMissing(ELDERS_FEATURE) ? [] : ["gdrive_elders"])]) if (db.prepare(`SELECT 1 FROM ${t} WHERE koppeling_id NOT IN (SELECT id FROM koppelingen) LIMIT 1`).get()) db.prepare(`DELETE FROM ${t} WHERE koppeling_id NOT IN (SELECT id FROM koppelingen)`).run();
  const kan = () => (db.prepare(`${BRON} WHERE k.fout IS NULL ORDER BY COALESCE(b.gekeken, 0)`).all() as Bron[]).filter((b) => open.includes(b.dienst) && doetMee(b.user_id, lezerVan(b).vooraf) && (lezerVan(b).mag?.(b.user_id, b.koppeling_id) ?? true) && aanDeBeurt(b, Date.now()));
  if (kan().length) await zwaarRonde("gdrive", async () => { for (const b of kan()) { await eenBron(bron(b.koppeling_id) ?? b); await adem(); } });
}
