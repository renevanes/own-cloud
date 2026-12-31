/** Bestanden (bijlagen, foto's) naar de opslag brengen, ophalen, nakijken en opruimen. */
import path from "node:path";
import { kijkHier, pakUit, staatHier } from "../../ingepakt.js";
import fs from "node:fs";
import { InArchief, type ObjectStore } from "../stores.js";
import { adem } from "../../druk.js";
import { FUNCTIE, opties } from "../../opslag/opties.js";
import { NU, opdrachtVoor } from "../../opslag/vanzelf.js";
import { nakijker } from "../goedekopie.js";
import { blijftWeg } from "../schijfnodig.js";
import { rekenVan } from "../klassekosten.js";
import { klasse, laagBijSchrijven, soortVan } from "../lagen.js";
import { runtime } from "../runtime.js";
import { ingepakt } from "../klein.js";
import { DecryptStream, EncryptStream, encryptedSize } from "../crypto.js";
import { door } from "../../stroom.js";
import { lijsten, tekortNu, tempo, tempoNu, verdeelRonde, vraagUitArchief } from "../verdelen.js";
import { isNotLeader } from "../fence.js";
import { schijfVol } from "../../schijfruimte.js";
import crypto from "node:crypto";
import { request } from "../../verkeer.js";
import { signGet } from "../transport.js";
import { pipeline } from "node:stream/promises";
import { eersteGrens, verlopen } from "../../prullenbak.js";
import { plekkenIn } from "../verwijzingen.js";
import type { ClusterService } from "../service.js";

const SHA_IN_NAME = /(?:^|\/)([0-9a-f]{64})(?:\.[a-z0-9]+)?$/;

export function unqueueBlob(cluster: ClusterService, rel: string) {
  cluster.db!.prepare("DELETE FROM blob_queue WHERE rel = ?").run(rel);
  cluster.safeBlobs.delete(rel);
  cluster.opServer.delete(rel);
  cluster.kopie.weg.delete(rel);
}

/** Dit bestand staat ook ergens anders. Alleen voor wat nog in de wachtrij staat: `safeBlobs` is daar altijd een deel van. */
export function isVeilig(cluster: ClusterService, rel: string) {
  if (cluster.db!.prepare("SELECT 1 FROM blob_queue WHERE rel = ?").get(rel)) cluster.safeBlobs.add(rel);
}
/** Staat ook al ergens anders, maar moet nog naar elke opslag. */
function naarElkeOpslag(cluster: ClusterService, rel: string) {
  cluster.db!.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)").run(rel, Date.now());
  if (!cluster.safeBlobs.has(rel)) { cluster.safeBlobs.add(rel); cluster.opServer.add(rel); }
}

/** Dit bestand kan in een opslag ontbreken: het gaat er opnieuw heen. */
export const opnieuwBrengen = (cluster: ClusterService, rel: string) => { cluster.db!.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)").run(rel, Date.now()); };

/** Een bestand naar één opslag. Loopt dat al, dan wachten we daarop in plaats van het nog eens te sturen. Lukt het niet, dan rust die opslag even. */
export function naarOpslag(cluster: ClusterService, s: ObjectStore, rel: string, abs: string, size: number): Promise<void> {
  const naam = `${s.name}/${rel}`, loopt = cluster.zetten.get(naam);
  if (loopt) return loopt;
  const p = (async () => {
    try {
      if (!(await s.head(`blobs/${rel}`))) await zetBlob(cluster, s, rel, abs, size);
      isVeilig(cluster, rel); cluster.opServer.delete(rel);
    } catch (e) {
      cluster.pauseStore(s.name);
      if (cluster.due(`blobErr:${s.name}`, 10 * 60_000)) cluster.event("store", `Bestand naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
      throw e;
    }
  })().finally(() => cluster.zetten.delete(naam));
  cluster.zetten.set(naam, p);
  return p;
}

/** Er komt veel binnen en de schijf is bijna vol: hooguit elke tien minuten kijken wat er af kan. */
function ruimBijImport(cluster: ClusterService) {
  const v = fs.statfsSync(cluster.dataDir);
  if (v.bavail < v.blocks * 0.15 && cluster.due("verdeelImport", 10 * 60_000)) cluster.verdeelNu();
}

/** Een stukje van de wachtrij naar elke opslag. True als het vlot ging en er waarschijnlijk nog meer ligt. */
export async function uploadBlobs(cluster: ClusterService, max = 20): Promise<boolean> {
  const db = cluster.db!;
  // Wat ergens niet lukte, wacht even: zo houden die bestanden nieuwere niet tegen.
  for (const [rel, at] of cluster.blobRetry) if (at <= Date.now()) cluster.blobRetry.delete(rel);
  const rows: { rel: string }[] = [];
  for (const r of db.prepare("SELECT rel FROM blob_queue ORDER BY rowid").iterate() as Iterable<{ rel: string }>) {
    if (cluster.blobRetry.has(r.rel)) continue;
    rows.push(r);
    if (rows.length >= max) break;
  }
  let vlot = rows.length >= max;
  await Promise.all(rows.map(async ({ rel }) => {
    const abs = path.join(cluster.dataDir, rel);
    if (!(await pakUit(abs))) {
      vlot = false;
      if (isReferenced(cluster, rel)) {
        cluster.fetchQueue.add(rel);
        if (cluster.due(`missing:${rel}`, 3600_000)) cluster.event("store", "Een lokaal bestand ontbreekt; herstel uit een andere kopie wordt geprobeerd", "warn");
      } else unqueueBlob(cluster, rel);
      return;
    }
    const size = fs.statSync(abs).size;
    let allOk = true;
    for (const s of cluster.stores) {
      if (cluster.paused(s.name)) { allOk = false; continue; }
      try { await naarOpslag(cluster, s, rel, abs, size); } catch { allOk = false; }
    }
    if (allOk) unqueueBlob(cluster, rel);
    else { vlot = false; cluster.blobRetry.set(rel, cluster.retryAt()); }
  }));
  // Bij een grote import loopt de schijf vol met wat al in de opslag staat: dan niet wachten op de volgende ronde.
  if (rows.length) ruimBijImport(cluster);
  return vlot;
}

/** Eén bestand naar één opslag, in de laag die bij het profiel past. Kent de opslag die laag toch niet, dan gewoon. */
export async function zetBlob(cluster: ClusterService, s: ObjectStore, rel: string, abs: string, size: number) {
  const klein = opties((k) => cluster.getSetting(k)).opslagInpakken && soortVan(rel) && !runtime.featureMissing(FUNCTIE) ? await ingepakt(abs, rel, size, path.join(cluster.dataDir, "tmp")) : null;
  try { await zetInhoud(cluster, s, rel, klein?.file ?? abs, klein?.size ?? size, !!klein); } finally { if (klein) fs.rmSync(klein.file, { force: true }); }
  if (klein && cluster.raft.isLeader()) cluster.db!.prepare("INSERT INTO opslag_klein (rel, bytes) VALUES (?, ?) ON CONFLICT(rel) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes").run(rel, encryptedSize(klein.size));
}

export async function zetInhoud(cluster: ClusterService, s: ObjectStore, rel: string, abs: string, size: number, klein: boolean) {
  const inhoud = () => door(fs.createReadStream(abs), new EncryptStream(cluster.keys.blobs!, klein)), groot = encryptedSize(size);
  const k = klasse(s.config, laagBijSchrijven(tempoNu(cluster, rel) ?? null, s.config, cluster.cfg.stores, rel, groot, rekenVan(cluster)));
  if (k) try { return await s.put(`blobs/${rel}`, inhoud(), groot, k.naam); } catch { /* hieronder zonder klasse */ }
  await s.put(`blobs/${rel}`, inhoud(), groot);
}

/** Bij welke cloud de schijf krap was toen we de vorige keer keken. */
const wasKrap = new WeakSet<ClusterService>();
/** Raakt de schijf van deze server krap, dan meteen kijken wat er veilig af kan, en niet pas bij de volgende ronde. Wat er weg mag bepaalt die ronde zelf. */
function ruimAlsHetKrapWordt(cluster: ClusterService) {
  if (!cluster.due("verdeelKijk", 60_000)) return;
  if (tekortNu(cluster) <= 0) wasKrap.delete(cluster); else if (!wasKrap.has(cluster) && cluster.due("verdeelWordtKrap", 3600e3)) { wasKrap.add(cluster); cluster.verdeelNu(); }
}

/** De laatste keer dat iemand "nu" zei, voor zover deze server weet. */
const gezegd = new WeakMap<ClusterService, string>();
/** Oude bestanden naar een goedkopere plek, elke zes uur (vaker als er veel ligt), en meteen als de eigenaar iets koos. Houdt de lus niet op. */
export function verdeel(cluster: ClusterService) {
  const nu = cluster.getSetting(NU) ?? ""; if (gezegd.get(cluster) !== nu) { gezegd.set(cluster, nu); cluster.verdeelNu(); }
  ruimAlsHetKrapWordt(cluster);
  if (cluster.verdeelt || !cluster.due("verdeel", process.env.CLUSTER_FAST === "1" ? 3000 : 6 * 3600e3)) return;
  cluster.verdeelt = true;
  const o = opdrachtVoor(cluster, cluster.self?.id);
  void verdeelRonde(cluster, Date.now(), adem).then((r) => { cluster.verdeling = r?.stand ?? null; if (r?.meer) cluster.timers.verdeel = 0; else if (o && r) cluster.opdrachtKlaar = o.at; }, (e) => { if (!isNotLeader(e)) console.error("verdelen:", (e as Error).message); }).finally(() => { cluster.verdeelt = false; });
}

/** Waar bestanden genoemd worden: tabel en kolom. */
export const blobPlekken = (cluster: ClusterService) => plekkenIn(cluster.db!).map((p): [string, string] => [p.tabel, p.kolom]);

/** Alle bestanden waar de database naar verwijst. In stukken: alles in één vraag zette een cloud met veel mail seconden stil. */
export async function referencedBlobs(cluster: ClusterService): Promise<string[]> {
  const uit: string[] = [], STUK = 5000;
  for (const [tabel, kolom] of blobPlekken(cluster)) {
    let vanaf = "";
    for (;;) {
      await new Promise((r) => setImmediate(r));
      if (!cluster.db) throw new Error("de database is dicht"); // nooit een halve lijst teruggeven: wat ontbreekt lijkt dan ongebruikt
      const l = cluster.db.prepare(`SELECT DISTINCT ${kolom} FROM ${tabel} WHERE ${kolom} > ? ORDER BY ${kolom} LIMIT ${STUK}`).pluck().all(vanaf) as string[];
      for (const p of l) if (!path.isAbsolute(p)) uit.push(p);
      if (l.length < STUK) break;
      vanaf = l.at(-1)!;
    }
  }
  return uit;
}

export function isReferenced(cluster: ClusterService, rel: string) {
  return blobPlekken(cluster).some(([tabel, kolom]) => cluster.db!.prepare(`SELECT 1 FROM ${tabel} WHERE ${kolom} = ? LIMIT 1`).get(rel));
}

/** Na herstel: alle ontbrekende bestanden op de achtergrond ophalen. */
export async function scanMissingBlobs(cluster: ClusterService) {
  const mist: string[] = []; let n = 0;
  for (const rel of await cluster.referencedBlobs()) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r)); // op een trage schijf duurt kijken naar elk bestand lang
    if (!cluster.elders.has(rel) && !staatHier(path.join(cluster.dataDir, rel))) mist.push(rel);
  }
  const tempoVan = tempo(cluster, undefined, { hier: true });
  // Een nieuwe server haalt niet eerst alles op om het daarna weer weg te doen: grote oude bestanden blijven in de opslag.
  const l = mist.some((rel) => tempoVan(rel)) ? await lijsten(cluster).catch(() => null) : null, oud: string[] = [], kijk = l && nakijker(cluster, l, { alleenBewezen: true });
  for (const rel of mist) {
    if (l && await blijftWeg(l, kijk!, tempoVan(rel), rel)) oud.push(rel);
    else cluster.fetchQueue.add(rel);
  }
  if (oud.length) cluster.elders.bewaar(oud);
}

export async function fetchSome(cluster: ClusterService) {
  if (!cluster.fetchQueue.size || cluster.fetchPause > Date.now()) return;
  // Een volle reserve kan niets overnemen: dan blijft de rest in de opslag tot er plek is (schijfwacht.ts).
  if (schijfVol(cluster.dataDir)) { cluster.fetchPause = Date.now() + 60_000; return; }
  const batch: string[] = [];
  for (const rel of cluster.fetchQueue) { if (net(cluster, rel)) continue; batch.push(rel); if (batch.length >= 8) break; }
  if (!batch.length) { cluster.fetchPause = Date.now() + 5000; return; }
  // Verwijst er niets meer naar (intussen weggegooid), dan hoeft het ook niet meer.
  const weg = batch.filter((rel) => !isReferenced(cluster, rel));
  if (weg.length) { for (const rel of weg) { cluster.fetchQueue.delete(rel); cluster.zoektocht.gevonden(rel); } return; }
  const ok = await Promise.all(batch.map(async (rel) => {
    const got = await cluster.fetchBlob(rel);
    cluster.fetchQueue.delete(rel);
    if (!got) cluster.fetchQueue.add(rel); // achteraan: wat nergens te vinden is, houdt de rest niet tegen
    // Misschien stond het maar in één opslag. uploadBlobs vult aan waar het ontbreekt.
    else if (cluster.stores.length > 1 && cluster.raft.isLeader()) naarElkeOpslag(cluster, rel);
    return got;
  }));
  if (!ok.some(Boolean)) cluster.fetchPause = Date.now() + 5000;
}

/** Een server die net niet antwoordde, slaan we even over: anders wacht elk bestand op hem. */
const stil = new Map<string, number>();
/** Antwoordt deze server, voor zover we weten? De leider hoort elke server elke tel, een ander alleen de leider. */
export function bereikbaar(cluster: ClusterService, m: { id: string }): boolean {
  if ((stil.get(m.id) ?? 0) > Date.now()) return false;
  return cluster.raft.role !== "leader" || Date.now() - (cluster.raft.peers.get(m.id)?.lastContact ?? 0) < 10_000;
}

/** Net gezien dat dit alleen in het archief staat: dan heeft meteen nog eens kijken geen zin. */
const NET = process.env.CLUSTER_FAST === "1" ? 1000 : 5 * 60_000;
const net = (cluster: ClusterService, rel: string) => Date.now() - (cluster.inArchief.get(rel) ?? 0) < NET;

/**
 * Haalt een bestand op bij een andere server of uit de opslag, ontsleutelt en controleert de hash. `van`: deze server heeft het zeker.
 * `vraag`: staat het alleen in het archief, laat het er dan uit halen. Wie zelf het diepe archief koos, beslist daar zelf over: dat kost geld.
 */
export function fetchBlob(cluster: ClusterService, rel: string, van?: string, vraag = true): Promise<boolean> {
  if (rel.includes("..") || (!vraag && net(cluster, rel) && !staatHier(path.join(cluster.dataDir, rel)))) return Promise.resolve(false);
  const running = cluster.fetching.get(rel);
  if (running) return running;
  const p = doFetchBlob(cluster, rel, van, vraag).finally(() => cluster.fetching.delete(rel));
  // Veel oude bestanden achter elkaar openen kan de schijf vullen: dan eerder ruimte maken dan de volgende ronde.
  void p.then((ok) => { const mens = cluster.terug.gevraagd.delete(rel), was = ok && cluster.elders.terug(rel); if (was && mens) cluster.terug.tel(kijkHier(path.join(cluster.dataDir, rel))?.size ?? 0); const v = was ? fs.statfsSync(cluster.dataDir) : null; if (v && v.bavail < v.blocks * 0.1 && cluster.due("verdeelKrap", 60_000)) cluster.verdeelNu(); }).catch(() => {});
  cluster.fetching.set(rel, p);
  return p;
}

/** Pas als dit klaar is, staat het er ook na een stroomstoring nog. */
async function vastOpSchijf(pad: string) { const f = await fs.promises.open(pad, "r"); try { await f.sync(); } finally { await f.close(); } }

export async function doFetchBlob(cluster: ClusterService, rel: string, van?: string, vraag = true): Promise<boolean> {
  const abs = path.join(cluster.dataDir, rel);
  if (await pakUit(abs)) { cluster.zoektocht.gevonden(rel); return true; }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${crypto.randomBytes(4).toString("hex")}.part`;
  const sources: (() => Promise<NodeJS.ReadableStream | null>)[] = [];
  const leider = cluster.raft.leader()?.id, servers = cluster.raft.members.filter((m) => m.kind === "data" && m.id !== cluster.self.id && (m.id === leider || m.id === van || bereikbaar(cluster, m)));
  const bij = (m: typeof servers[number]) => async () => {
    try {
      const r = await request(`${m.clusterUrl}/cluster/blob?p=${encodeURIComponent(rel)}&t=${signGet(cluster.keys.cluster, rel)}`, { signal: AbortSignal.timeout(30 * 60_000), headersTimeout: 30_000, bodyTimeout: 60_000 });
      stil.delete(m.id);
      if (r.statusCode !== 200) { await r.body.dump(); if (r.statusCode === 404) cluster.zoektocht.heeftNiet(rel, m.id); return null; }
      return r.body;
    } catch (e) { stil.set(m.id, Date.now() + 30_000); throw e; }
  };
  const eerst = servers.filter((m) => m.id === van || m.id === leider).sort((a, b) => Number(b.id === van) - Number(a.id === van));
  sources.push(...eerst.map(bij));
  // De werkopslag eerst: een back-up kan in het archief staan.
  for (const s of [...cluster.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"))) sources.push(() => s.get(`blobs/${rel}`));
  // En anders bij elke andere server: een vorige leider kan iets hebben wat nog nergens anders staat.
  const rest = servers.filter((m) => !eerst.includes(m)), vanaf = sources.length;
  sources.push(...rest.map(bij));
  // Kreeg je cloud nieuwe sleutels, dan kan het nog alleen in de vorige opslag staan (herkomst.ts).
  for (const s of cluster.bronnen) sources.push(() => s.get(`blobs/${rel}`));
  let archief = false, onzeker = !cluster.stores.length, stuk = false;
  for (const [i, src] of sources.entries()) {
    let open = false;
    try {
      const stream = await src();
      if (!stream) continue;
      open = true;
      const hash = crypto.createHash("sha256");
      const out = fs.createWriteStream(tmp);
      const dec = new DecryptStream(cluster.keys.blobs!);
      dec.on("data", (c: Buffer) => hash.update(c));
      await pipeline(stream, dec, out);
      const m = SHA_IN_NAME.exec(rel);
      if (m && !rel.includes("/thumbs/") && hash.digest("hex") !== m[1]) throw new Error("hash klopt niet");
      // Naast de rest, niet ertussen: een trage schijf doet er tientallen milliseconden over, en die van acht bestanden tegelijk kosten samen weinig meer dan die van één.
      await vastOpSchijf(tmp);
      fs.renameSync(tmp, abs);
      await vastOpSchijf(path.dirname(abs));
      cluster.zoektocht.gevonden(rel); cluster.inArchief.delete(rel);
      if (!cluster.raft.isLeader()) ruimBijImport(cluster); // een reserve brengt niets naar de opslag, maar loopt net zo hard vol
      if (cluster.raft.isLeader() && cluster.stores.length && (i >= vanaf || i < eerst.length)) naarElkeOpslag(cluster, rel); // kwam van een server, dus misschien staat het in geen enkele opslag
      return true;
    } catch (e) {
      archief ||= e instanceof InArchief;
      // Een opslag die niet antwoordt of een volle schijf zegt niets over het bestand; iets wat er wel is maar niet te lezen, is beschadigd.
      if (!open || /^(E[A-Z]+$|UND_)/.test((e as NodeJS.ErrnoException).code ?? "")) onzeker = true; else stuk = true;
      fs.rmSync(tmp, { force: true });
    }
  }
  if (archief) { if (cluster.inArchief.size > 20_000) cluster.inArchief.clear(); cluster.inArchief.set(rel, Date.now()); }
  if (archief && (vraag || !tempoNu(cluster, rel)?.diep) && cluster.due(`archief:${rel}`, 12 * 3600e3) && await vraagUitArchief(cluster, rel) && cluster.due("archiefMelding", 3600e3) && cluster.raft.isLeader())
    cluster.event("store", "Bestanden worden uit het archief gehaald. Dat kan een paar uur duren.", "warn");
  if (!onzeker) cluster.zoektocht.nergens(rel, stuk ? "beschadigd" : "nergens");
  return false;
}

export async function reconcileBlobs(cluster: ClusterService) {
  const db = cluster.db!;
  const refs = new Set(await cluster.referencedBlobs());
  const lists = new Map<string, Set<string>>();
  for (const s of cluster.stores) {
    try { lists.set(s.name, new Set((await s.list("blobs/")).map((o) => o.key.slice(6)))); } catch (e) {
      cluster.event("reconcile", `Controle ${s.name} mislukt: ${(e as Error).message}`, "warn");
    }
  }
  for (const [name, have] of lists) {
    const ins = db.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)");
    let n = 0, gezien = 0;
    // Een bestand dat niet meer op de server staat: eerst ophalen, daarna gaat het vanzelf naar deze opslag.
    for (const r of refs) {
      if (have.has(r)) continue;
      if (++gezien % 200 === 0) await new Promise((klaar) => setImmediate(klaar));
      if (cluster.elders.has(r)) { cluster.fetchQueue.add(r); n++; }
      else if (staatHier(path.join(cluster.dataDir, r))) {
        ins.run(r, Date.now()); n++;
        if ([...lists.values()].some((l) => l.has(r))) cluster.safeBlobs.add(r);
      } else cluster.fetchQueue.add(r); // ook hier niet: misschien heeft een andere server het
    }
    if (n && cluster.toCheck.has(name)) cluster.event("reconcile", `${n} bestanden worden naar ${name} gekopieerd`);
    else if (n) cluster.event("reconcile", `${n} bestanden ontbraken in ${name}; worden opnieuw geüpload`, "warn");
    cluster.toCheck.delete(name);
  }
  if (cluster.toCheck.size) cluster.timers.reconcile = Date.now() - 12 * 3600e3 + 10 * 60_000; // over tien minuten nog eens
}

export function purgeTrash(cluster: ClusterService) {
  const db = cluster.db!;
  const nu = Date.now();
  const rows = verlopen(db.prepare("SELECT id, user_id, deleted_at, path, thumb_path FROM photos WHERE deleted_at IS NOT NULL AND deleted_at < ?").all(eersteGrens(nu)) as { id: number; user_id: number; deleted_at: number; path: string; thumb_path: string | null }[], nu);
  for (const r of rows) {
    db.prepare("DELETE FROM photos WHERE id = ?").run(r.id);
    // Lokale kopie weg (tenzij een andere gebruiker dezelfde foto heeft); in de opslag blijft het bestand
    // staan (weggegooid.ts).
    const inUse = (p: string) => !!db.prepare("SELECT 1 FROM photos WHERE path = ? OR thumb_path = ? LIMIT 1").get(p, p);
    if (!inUse(r.path)) fs.rmSync(path.join(cluster.dataDir, r.path), { force: true });
    if (r.thumb_path && !inUse(r.thumb_path)) fs.rmSync(path.join(cluster.dataDir, r.thumb_path), { force: true });
  }
}
