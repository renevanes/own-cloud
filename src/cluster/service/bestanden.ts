/** Bestanden (bijlagen, foto's) naar de opslag brengen, ophalen, nakijken en opruimen. */
import path from "node:path";
import { pakUit, staatHier } from "../../ingepakt.js";
import fs from "node:fs";
import { InArchief, type ObjectStore } from "../stores.js";
import { FUNCTIE, opties } from "../../opslag/opties.js";
import { SERVER_MIN, doetMee, klasse, laagBijSchrijven, magVanServer, soortVan } from "../lagen.js";
import { runtime } from "../runtime.js";
import { ingepakt } from "../klein.js";
import { DecryptStream, EncryptStream, encryptedSize } from "../crypto.js";
import { door } from "../../stroom.js";
import { lijsten, tempo, tempoNu, verdeelRonde, vraagUitArchief } from "../verdelen.js";
import { isNotLeader } from "../fence.js";
import { schijfVol } from "../../schijfruimte.js";
import crypto from "node:crypto";
import { request } from "../../verkeer.js";
import { signGet } from "../transport.js";
import { pipeline } from "node:stream/promises";
import { eersteGrens, verlopen } from "../../prullenbak.js";
import type { ClusterService } from "../service.js";

const SHA_IN_NAME = /(?:^|\/)([0-9a-f]{64})(?:\.[a-z0-9]+)?$/;

export function unqueueBlob(cluster: ClusterService, rel: string) {
  cluster.db!.prepare("DELETE FROM blob_queue WHERE rel = ?").run(rel);
  cluster.safeBlobs.delete(rel);
}

export async function uploadBlobs(cluster: ClusterService, max = 20) {
  const db = cluster.db!;
  // Wat ergens niet lukte, wacht even: zo houden die bestanden nieuwere niet tegen.
  for (const [rel, at] of cluster.blobRetry) if (at <= Date.now()) cluster.blobRetry.delete(rel);
  const rows: { rel: string }[] = [];
  for (const r of db.prepare("SELECT rel FROM blob_queue ORDER BY added").iterate() as Iterable<{ rel: string }>) {
    if (cluster.blobRetry.has(r.rel)) continue;
    rows.push(r);
    if (rows.length >= max) break;
  }
  await Promise.all(rows.map(async ({ rel }) => {
    const abs = path.join(cluster.dataDir, rel);
    if (!(await pakUit(abs))) {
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
      try {
        if (!(await s.head(`blobs/${rel}`))) await zetBlob(cluster, s, rel, abs, size);
        cluster.safeBlobs.add(rel);
      } catch (e) {
        allOk = false;
        cluster.pauseStore(s.name);
        if (cluster.due(`blobErr:${s.name}`, 10 * 60_000)) cluster.event("store", `Bestand naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
      }
    }
    if (allOk) unqueueBlob(cluster, rel);
    else cluster.blobRetry.set(rel, cluster.retryAt());
  }));
  // Bij een grote import loopt de schijf vol met wat al in de opslag staat: dan niet wachten op de volgende ronde.
  if (rows.length) { const v = fs.statfsSync(cluster.dataDir); if (v.bavail < v.blocks * 0.15 && cluster.due("verdeelImport", 10 * 60_000)) cluster.verdeelNu(); }
}

/** Eén bestand naar één opslag, in de laag die bij het profiel past. Kent de opslag die laag toch niet, dan gewoon. */
export async function zetBlob(cluster: ClusterService, s: ObjectStore, rel: string, abs: string, size: number) {
  const klein = opties((k) => cluster.getSetting(k)).opslagInpakken && soortVan(rel) && !runtime.featureMissing(FUNCTIE) ? await ingepakt(abs, rel, size, path.join(cluster.dataDir, "tmp")) : null;
  try { await zetInhoud(cluster, s, rel, klein?.file ?? abs, klein?.size ?? size, !!klein); } finally { if (klein) fs.rmSync(klein.file, { force: true }); }
  if (klein && cluster.raft.isLeader()) cluster.db!.prepare("INSERT INTO opslag_klein (rel, bytes) VALUES (?, ?) ON CONFLICT(rel) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes").run(rel, encryptedSize(klein.size));
}

export async function zetInhoud(cluster: ClusterService, s: ObjectStore, rel: string, abs: string, size: number, klein: boolean) {
  const inhoud = () => door(fs.createReadStream(abs), new EncryptStream(cluster.keys.blobs!, klein)), groot = encryptedSize(size);
  const k = klasse(s.config, laagBijSchrijven(tempoNu(cluster, rel) ?? null, s.config, cluster.cfg.stores, rel, groot));
  if (k) try { return await s.put(`blobs/${rel}`, inhoud(), groot, k.naam); } catch { /* hieronder zonder klasse */ }
  await s.put(`blobs/${rel}`, inhoud(), groot);
}

/** Oude bestanden naar een goedkopere plek, elke zes uur (vaker als er veel ligt). Houdt de lus niet op. */
export function verdeel(cluster: ClusterService) {
  if (cluster.verdeelt || !cluster.due("verdeel", process.env.CLUSTER_FAST === "1" ? 3000 : 6 * 3600e3)) return;
  cluster.verdeelt = true;
  void verdeelRonde(cluster).then((r) => { cluster.verdeling = r?.stand ?? null; if (r?.meer) cluster.timers.verdeel = 0; }, (e) => { if (!isNotLeader(e)) console.error("verdelen:", (e as Error).message); }).finally(() => { cluster.verdeelt = false; });
}

/** Waar bestanden genoemd worden: tabel en kolom. */
export function blobPlekken(cluster: ClusterService): [string, string][] {
  const wacht = cluster.db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_wacht'").get(); // een oudere leider of back-up heeft die nog niet
  return [["messages", "raw_path"], ["attachments", "path"], ["photos", "path"], ["photos", "thumb_path"], ["mail_outbox", "raw_path"], ...(wacht ? [["mail_wacht", "raw_path"] as [string, string]] : []),
    ["import_chunks", "path"], ["kluis_delen", "path"], ["appbackup_delen", "path"], ["file_versions", "path"], ["files", "path"]];
}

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
  const tempoVan = tempo(cluster);
  // Een nieuwe server haalt niet eerst alles op om het daarna weer weg te doen: grote oude bestanden blijven in de opslag.
  const l = mist.some((rel) => tempoVan(rel)) ? await lijsten(cluster).catch(() => null) : null, oud: string[] = [];
  for (const rel of mist) {
    const t = tempoVan(rel), o = l ? [...l.values()].map((x) => x.get(rel)).filter((x) => x !== undefined) : [];
    if (t && o.length && doetMee(rel) && o[0].size >= SERVER_MIN && magVanServer(l!, rel, o[0].size) && Date.now() - Math.min(...o.map((x) => x.at ?? Infinity)) > t.dagen * 864e5) oud.push(rel);
    else cluster.fetchQueue.add(rel);
  }
  if (oud.length) cluster.elders.bewaar(oud);
}

export async function fetchSome(cluster: ClusterService) {
  if (!cluster.fetchQueue.size || cluster.fetchPause > Date.now()) return;
  // Een volle reserve kan niets overnemen: dan blijft de rest in de opslag tot er plek is (schijfwacht.ts).
  if (schijfVol(cluster.dataDir)) { cluster.fetchPause = Date.now() + 60_000; return; }
  const batch = [...cluster.fetchQueue].slice(0, 8);
  // Verwijst er niets meer naar (intussen weggegooid), dan hoeft het ook niet meer.
  const weg = batch.filter((rel) => !isReferenced(cluster, rel));
  if (weg.length) { for (const rel of weg) { cluster.fetchQueue.delete(rel); cluster.zoektocht.gevonden(rel); } return; }
  const ok = await Promise.all(batch.map(async (rel) => {
    const got = await cluster.fetchBlob(rel);
    cluster.fetchQueue.delete(rel);
    if (!got) cluster.fetchQueue.add(rel); // achteraan: wat nergens te vinden is, houdt de rest niet tegen
    else if (cluster.stores.length > 1 && cluster.raft.isLeader()) {
      // Misschien stond het maar in één opslag. uploadBlobs vult aan waar het ontbreekt.
      cluster.db!.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)").run(rel, Date.now());
      cluster.safeBlobs.add(rel);
    }
    return got;
  }));
  if (!ok.some(Boolean)) cluster.fetchPause = Date.now() + 5000;
}

/** Haalt een bestand op bij de leider of uit de opslag, ontsleutelt en controleert de hash. */
export function fetchBlob(cluster: ClusterService, rel: string): Promise<boolean> {
  if (rel.includes("..")) return Promise.resolve(false);
  const running = cluster.fetching.get(rel);
  if (running) return running;
  const p = doFetchBlob(cluster, rel).finally(() => cluster.fetching.delete(rel));
  // Veel oude bestanden achter elkaar openen kan de schijf vullen: dan eerder ruimte maken dan de volgende ronde.
  void p.then((ok) => { const v = ok && cluster.elders.has(rel) ? fs.statfsSync(cluster.dataDir) : null; if (v && v.bavail < v.blocks * 0.1 && cluster.due("verdeelKrap", 60_000)) cluster.verdeelNu(); }).catch(() => {});
  cluster.fetching.set(rel, p);
  return p;
}

export async function doFetchBlob(cluster: ClusterService, rel: string): Promise<boolean> {
  const abs = path.join(cluster.dataDir, rel);
  if (await pakUit(abs)) { cluster.zoektocht.gevonden(rel); return true; }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${crypto.randomBytes(4).toString("hex")}.part`;
  const sources: (() => Promise<NodeJS.ReadableStream | null>)[] = [];
  const leader = cluster.raft.leader();
  if (leader && leader.id !== cluster.self.id && leader.kind === "data") {
    sources.push(async () => {
      const r = await request(`${leader.clusterUrl}/cluster/blob?p=${encodeURIComponent(rel)}&t=${signGet(cluster.keys.cluster, rel)}`, { signal: AbortSignal.timeout(120_000) });
      if (r.statusCode !== 200) { await r.body.dump(); return null; }
      return r.body;
    });
  }
  // De werkopslag eerst: een back-up kan in het archief staan.
  for (const s of [...cluster.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"))) sources.push(() => s.get(`blobs/${rel}`));
  let archief = false, onzeker = !cluster.stores.length, stuk = false;
  for (const src of sources) {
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
      const fd = fs.openSync(tmp, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, abs);
      const directory = fs.openSync(path.dirname(abs), "r"); try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
      cluster.zoektocht.gevonden(rel);
      return true;
    } catch (e) {
      archief ||= e instanceof InArchief;
      // Een opslag die niet antwoordt of een volle schijf zegt niets over het bestand; iets wat er wel is maar niet te lezen, is beschadigd.
      if (!open || /^(E[A-Z]+$|UND_)/.test((e as NodeJS.ErrnoException).code ?? "")) onzeker = true; else stuk = true;
      fs.rmSync(tmp, { force: true });
    }
  }
  if (archief && cluster.due(`archief:${rel}`, 12 * 3600e3) && await vraagUitArchief(cluster, rel) && cluster.due("archiefMelding", 3600e3) && cluster.raft.isLeader())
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
      }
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
    // Lokale kopie weg (tenzij een andere gebruiker dezelfde foto heeft); in de back-upopslag blijft het bestand
    // bewaard (bewaartermijn bij de aanbieder).
    const inUse = (p: string) => !!db.prepare("SELECT 1 FROM photos WHERE path = ? OR thumb_path = ? LIMIT 1").get(p, p);
    if (!inUse(r.path)) fs.rmSync(path.join(cluster.dataDir, r.path), { force: true });
    if (r.thumb_path && !inUse(r.thumb_path)) fs.rmSync(path.join(cluster.dataDir, r.thumb_path), { force: true });
  }
}
