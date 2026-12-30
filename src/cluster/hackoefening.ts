/**
 * De hackoefening: komt je cloud terug als iemand op je servers inbreekt en daar je back-up probeert te vernielen? Elk kwartaal, bij elke back-up, in een eigen
 * tijdelijke map (`oefening/…`) met alleen verzonnen gegevens en eigen sleutels. Van je echte back-up raakt hij niets aan, en er is geen server voor nodig.
 *
 *  1. Je cloud zet er een klein cloudje neer: een database, een paar losse wijzigingen en wat bestanden.
 *  2. Daarna doet hij wat een inbreker met de sleutel van je servers zou doen: alles overschrijven, alles wissen, en ook de oude versies voorgoed proberen te wissen.
 *  3. Hij gaat terug naar vlak ervoor, precies zoals Beheer dat doet (terugkijken.ts), en kijkt elk bestand na.
 *
 * Goed is het pas als alles terugkomt én er geen enkele oude versie echt weg te krijgen was. Kan je cloud in deze back-up niets wissen, dan blijft de map staan
 * tot het slot eraf is; dat is minder dan een MB (`onthoudRest`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { makeSnapshot, restoreFromStore, uploadSegment } from "./backup.js";
import type { Ronde } from "./backupcontrole.js";
import type { DoelRij } from "./backupdoelen.js";
import { doetMee } from "./bewaarschema.js";
import { entriesAfter, installReplication, setLease, setTerm } from "./changelog.js";
import { decryptBuffer, encryptBuffer } from "./crypto.js";
import { onthoudRest, tijdelijk } from "./oefening/regie.js";
import { verifyRestoredBlobs } from "./recovery.js";
import type { ClusterService } from "./service.js";
import { kenmerk, S3Store, type ObjectStore, type StoreConfig } from "./stores.js";
import { zonderNa } from "./terugkijken.js";

const BESTANDEN = 8, TERM = 3, UUR = 3600e3, slaap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Zo lang proberen we de tijdelijke map nog weg te halen. Een slot is hooguit een half jaar. */
const RUIMTIJD = 400 * 864e5;
interface Sleutels { db: Buffer; blobs: Buffer }

/**
 * Een nieuwe database met dezelfde tabellen als die van je cloud, maar zonder iets erin. Het zoeken doet niet mee: dat is geen gegeven.
 * Er komt alleen iets in `files`, dus alleen daar houdt hij wijzigingen bij. Bij alle honderden tabellen kostte dat op een kleine server vier seconden
 * rekenen achter elkaar, en zo lang stond je hele cloud stil (30-12-2026).
 */
export function nagemaakt(bron: Database.Database, file: string): Database.Database {
  const db = new Database(file), lijst = (b: Database.Database) => new Set((b.pragma("table_list") as { schema: string; name: string; type: string }[]).filter((t) => t.schema === "main" && t.type === "table" && !t.name.startsWith("sqlite_")).map((t) => t.name));
  db.pragma("synchronous = OFF");
  const gewoon = lijst(bron), tabellen = (bron.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL").all() as { name: string; sql: string }[]).filter((t) => gewoon.has(t.name)), stappen = bron.prepare("SELECT id, name FROM _schema_migrations").all() as { id: number; name: string }[];
  const maak = (welke: (naam: string) => boolean) => { const er = lijst(db); db.transaction(() => { for (const t of tabellen) if (!er.has(t.name) && welke(t.name)) db.exec(t.sql); })(); };
  maak((n) => n === "files" || n.startsWith("_")); installReplication(db); maak(() => true);
  const zet = db.prepare("INSERT INTO _schema_migrations (id, name) VALUES (?, ?)"); db.transaction(() => { for (const m of stappen) zet.run(m.id, m.name); })();
  setTerm(db, TERM); setLease(db, Date.now() + UUR);
  return db;
}

/** Zet het verzonnen cloudje neer. Geeft de stand die erbij hoort, om straks te vergelijken. */
async function zetKlaar(bron: Database.Database, map: ObjectStore, k: Sleutels, werk: string): Promise<Buffer> {
  const db = nagemaakt(bron, path.join(werk, "verzonnen.sqlite")), stand = Buffer.from(JSON.stringify({ stand: crypto.randomUUID() }));
  try {
    const erbij = async (n: number) => {
      for (let i = 0; i < n; i++) {
        const raw = crypto.randomBytes(1024 + crypto.randomInt(32 * 1024)), sha = crypto.createHash("sha256").update(raw).digest("hex"), rel = `files/${sha.slice(0, 2)}/${sha}`;
        db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, ?, ?, ?, ?, 0, 1, 1)").run(`verzonnen-${sha.slice(0, 12)}.bin`, rel, raw.length, sha);
        await map.put(`blobs/${rel}`, await encryptBuffer(k.blobs, raw));
      }
    };
    await erbij(BESTANDEN / 2);
    const vol = await makeSnapshot(db, k.db, werk);
    try { await map.put(vol.key, vol.open(), vol.size); } finally { await vol.cleanup(); }
    await erbij(BESTANDEN / 2);
    const mis = [...(await uploadSegment([map], k.db, entriesAfter(db, vol.seq))).values()].find(Boolean);
    if (mis) throw mis;
    await map.put("manifest.enc", await encryptBuffer(k.db, stand));
    return stand;
  } finally { db.close(); }
}

/** Een opslag bestaat uit veel machines, en hun klokken lopen niet precies gelijk. Zoveel ruimte zit er tussen wat ervoor en wat erna kwam. */
const SPELING = () => (process.env.CLUSTER_FAST === "1" ? 0 : 3000);
/** Een moment waar alles van nu voor ligt en alles van straks na, op de klok van de opslag. Die rekent in hele seconden. */
async function tussenIn(map: S3Store): Promise<number> {
  const moment = (Math.floor(await map.klok() / 1000) + 1) * 1000 + SPELING();
  for (let i = 0; i < 40; i++) { await slaap(600); if (await map.klok() >= moment + SPELING()) return moment; }
  throw new Error(`${map.name}: de klok van de opslag loopt niet`);
}

/** Wat iemand met de sleutel van je servers zou doen. Geeft hoeveel oude versies er echt weg gingen. */
async function verniel(map: S3Store): Promise<number> {
  for (const { key } of await map.list("")) {
    await map.put(key, crypto.randomBytes(2048));
    await map.delete(key).catch(() => { /* mag je server dat niet, des te beter */ });
  }
  return map.wisMetGeweld();
}

/** Terug naar vlak voor de inbraak, en alles nakijken. */
async function haalTerug(toen: StoreConfig, k: Sleutels, stand: Buffer, werk: string) {
  const s = new S3Store(toen), dest = path.join(werk, "terug.sqlite"), r = await restoreFromStore(s, k.db, dest);
  if (!r) return { mist: BESTANDEN, stuk: 0, melding: "de database was weg" };
  const db = new Database(dest);
  try {
    const p = await verifyRestoredBlobs(db, s, k.blobs), m = await s.getBuffer("manifest.enc"), zelfde = !!m && (await decryptBuffer(k.db, m).catch(() => null))?.equals(stand);
    return { mist: BESTANDEN - p.checked - p.damaged, stuk: p.damaged, ...(zelfde ? {} : { melding: "de stand van je cloud klopte niet" }) };
  } finally { db.close(); }
}

async function bij(svc: ClusterService, s: ObjectStore, tussendoor: () => Promise<void>): Promise<DoelRij> {
  const begin = Date.now(), rij = (w: Pick<DoelRij, "stand"> & Partial<DoelRij>): DoelRij => ({ store: s.name, kenmerk: kenmerk(s.config), ok: w.stand === "goed", durationMs: Date.now() - begin, totaal: BESTANDEN, mist: 0, stuk: 0, ...w });
  // Een map op een schijf bewaart niets van wat eroverheen gaat, en sommige aanbieders doen dat alleen als het aan staat.
  if (s.config.type !== "s3" || !(await s.versiebeheer!())) return rij({ stand: "leeg", waarom: "zonder", totaal: 0 });
  const id = crypto.randomBytes(5).toString("hex"), plek = tijdelijk(s, { id }), map = new S3Store(plek), k = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32) };
  if (!(await map.zietVersies())) return rij({ stand: "leeg", waarom: "zicht", totaal: 0 });
  const werk = fs.mkdtempSync(path.join(os.tmpdir(), "hackoefening-"));
  try {
    const stand = await zetKlaar(svc.db!, map, k, werk); await tussendoor();
    const moment = await tussenIn(map), weg = await verniel(map); await slaap(SPELING()); await tussendoor();
    const [toen] = await zonderNa([plek], moment);
    const uit = await haalTerug(toen, k, stand, werk).catch(async (e: Error) => { await map.klok(); return { mist: BESTANDEN, stuk: 0, melding: e.message.slice(0, 200) }; }); // antwoordt de opslag niet, dan is het geen uitslag
    if (weg) return rij({ stand: "mis", waarom: "wisbaar", ...uit });
    return uit.mist || uit.stuk || uit.melding ? rij({ stand: "mis", waarom: "kwijt", ...uit }) : rij({ stand: "goed" });
  } finally {
    fs.rmSync(werk, { recursive: true, force: true });
    if (svc.raft.isLeader()) onthoudRest(svc, s, id, Date.now() + RUIMTIJD);
  }
}

/** Een voor een elke back-up. Een werkopslag niet: daar hoort je cloud te kunnen wissen. */
export const hackPlekken = <T extends { purpose: string; config: StoreConfig }>(stores: T[]) => stores.filter(doetMee);
export async function oefenInbraak(svc: ClusterService, ronde: Ronde): Promise<DoelRij[]> {
  const plekken = hackPlekken(svc.stores), uit: DoelRij[] = []; let stop: unknown;
  const tussendoor = () => ronde.tussendoor().catch((e) => { stop = e; throw e; });
  const eens = async (s: ObjectStore): Promise<DoelRij> => {
    ronde.ver(s.name, 0, 0); await tussendoor();
    try { return await bij(svc, s, tussendoor); } catch (e) {
      if (stop) throw stop;
      console.warn(`hackoefening, ${s.name}:`, (e as Error).message);
      return { store: s.name, kenmerk: kenmerk(s.config), ok: false, stand: "stil", durationMs: 0, totaal: 0, mist: 0, stuk: 0, melding: (e as Error).message.slice(0, 200) };
    }
  };
  for (const s of plekken) uit.push(await eens(s));
  // Eén hapering in het netwerk is nog geen uitslag: wie niet antwoordde krijgt aan het eind nog een kans, en niet pas morgen.
  if (uit.some((r) => r.stand === "stil")) await slaap(5 * SPELING());
  for (const [i, s] of plekken.entries()) if (uit[i].stand === "stil") uit[i] = await eens(s);
  return uit;
}
