/** Wijzigingen en volledige back-ups naar de opslag, en opslag koppelen of loslaten. */
import path from "node:path";
import { pakUit } from "../../ingepakt.js";
import fs from "node:fs";
import { type StoreConfig } from "../stores.js";
import { geenLeider } from "../fence.js";
import { entriesAfter, lastSeq } from "../changelog.js";
import { lijsten } from "../verdelen.js";
import { laagVan } from "../lagen.js";
import { SEGMENT_MAX } from "../inhalen.js";
import { makeSnapshot, uploadSegment } from "../backup.js";
import { eisPlaatsVoorBackup } from "../schijfwacht.js";
import { zetBlob } from "./bestanden.js";
import type { ClusterService } from "../service.js";

export function veiligeKopie(cluster: ClusterService, rel: string) {
  const loopt = cluster.onderweg.get(rel);
  if (loopt) return loopt;
  const p = (async () => {
    const abs = path.join(cluster.dataDir, rel);
    if (!(await pakUit(abs))) return "weg" as const;
    for (const store of cluster.stores) {
      try {
        if (!(await store.head(`blobs/${rel}`))) await zetBlob(cluster, store, rel, abs, fs.statSync(abs).size);
        cluster.safeBlobs.add(rel);
        return "ok" as const;
      } catch { /* de volgende opslag */ }
    }
    return "nergens" as const;
  })().finally(() => cluster.onderweg.delete(rel));
  cluster.onderweg.set(rel, p);
  return p;
}

/**
 * Een extra back-up koppelen (of de sleutel ervan vernieuwen), met behoud van alle andere opslag. Nog eens met dezelfde
 * gegevens: dan verandert er niets en zie je alleen hoe ver de back-up is.
 */
export async function linkBackup(cluster: ClusterService, store: StoreConfig) {
  if (!cluster.raft.isLeader() || !cluster.db) throw geenLeider();
  const cur = cluster.cfg.stores.find((s) => s.name === store.name);
  if (cur && cur.purpose !== "backup") throw new Error("Er is al een andere opslag met deze naam");
  if (!cur || JSON.stringify(Object.entries(cur).sort()) !== JSON.stringify(Object.entries(store).sort())) {
    const stores = [...cluster.cfg.stores.filter((s) => s.name !== store.name), store];
    await cluster.zetBeheer({ stores });
    cluster.manifestDirty = true;
    cluster.event("config", cur ? "Extra back-up bijgewerkt" : "Extra back-up gekoppeld");
  }
  const lag = Math.max(0, lastSeq(cluster.db) - (cluster.storeProgress.get(store.name) ?? 0));
  const files = cluster.blobQueueLength();
  return { ok: true, lag, files, complete: lag === 0 && files === 0 && !cluster.fetchQueue.size && !cluster.toCheck.has(store.name) };
}

/**
 * Een opslagplaats niet meer gebruiken. Er wordt niets gewist, en het kan alleen als alles al in minstens twee andere staat. Koos de
 * eigenaar in het profiel voor één back-up, dan is één andere genoeg (`over`); dan staat ook elk bestand nog op deze server.
 */
export async function unlinkStore(cluster: ClusterService, name: string, over: 1 | 2 = 2) {
  if (!cluster.raft.isLeader() || !cluster.db) throw geenLeider();
  if (!cluster.cfg.stores.some((s) => s.name === name)) return { ok: true };
  // Een bestand telt pas als het in álle opslag staat; de lijst met wachtende bestanden is dus streng genoeg.
  const vol = cluster.cfg.stores.filter((s) => s.name !== name && !cluster.toCheck.has(s.name) && (cluster.storeProgress.get(s.name) ?? 0) >= lastSeq(cluster.db!));
  const bestanden = cluster.blobQueueLength() ? await blobsElders(cluster, name) : true;
  if (vol.length < over || (over === 1 && cluster.elders.lijst.length > 0) || !bestanden || cluster.fetchQueue.size) return { ok: false };
  // Er moet een opslag overblijven die alles meteen kan geven.
  const lijst = await lijsten(cluster);
  if (!vol.some((s) => { const l = lijst.get(s.name); return l && ![...l.values()].some((o) => laagVan(o.klasse) === "archief"); })) return { ok: false };
  await cluster.zetBeheer({ stores: cluster.cfg.stores.filter((s) => s.name !== name) });
  cluster.manifestDirty = true;
  cluster.event("config", "Een opslagplaats wordt niet meer gebruikt");
  return { ok: true };
}

/** Staan de wachtende bestanden in alle opslag behalve `name`? Dan wachten ze alleen nog op die ene. */
export async function blobsElders(cluster: ClusterService, name: string) {
  const rels = (cluster.db!.prepare("SELECT rel FROM blob_queue LIMIT 5001").all() as { rel: string }[]).map((r) => r.rel);
  // Staat een eigen machine al dagen uit, dan wachten er veel. Daarom twintig tegelijk.
  if (rels.length > 5000) return false;
  try {
    for (const s of cluster.stores) if (s.name !== name) for (let i = 0; i < rels.length; i += 20) if (!(await Promise.all(rels.slice(i, i + 20).map((rel) => s.head(`blobs/${rel}`)))).every(Boolean)) return false;
    return true;
  } catch { return false; }
}

/** `upTo`: stop zodra één opslag tot en met deze wijziging bij is (voor het bevestigen van een schrijfactie). */
export async function uploadSegments(cluster: ClusterService, upTo?: number) {
  const db = cluster.db!;
  const order = [...cluster.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"));
  for (const s of order) {
    if (upTo !== undefined && order.some((x) => (cluster.storeProgress.get(x.name) ?? 0) >= upTo)) break;
    if (upTo === undefined && cluster.paused(s.name)) continue;
    const from = cluster.storeProgress.get(s.name) ?? 0;
    const entries = entriesAfter(db, from, SEGMENT_MAX);
    if (!entries.length && (from > 0 || !lastSeq(db))) continue;
    if (!from || entries[0].seq !== from + 1) {
      // Lege opslag, of onze log begint later dan wat deze opslag mist: maak een snapshot, dat vult het gat.
      await cluster.snapshot([s]).catch((e) => { backupMislukt(cluster, e); cluster.pauseStore(s.name); });
      continue;
    }
    const res = await uploadSegment([s], cluster.keys.db!, entries);
    const err = res.get(s.name);
    if (err) {
      cluster.pauseStore(s.name);
      if (cluster.due(`storeErr:${s.name}`, 10 * 60_000)) cluster.event("store", `Upload naar ${s.name} mislukt: ${err.message}`, "warn");
    } else cluster.storeProgress.set(s.name, entries[entries.length - 1].seq);
  }
  cluster.uploadedSeq = Math.min(...cluster.stores.map((s) => cluster.storeProgress.get(s.name) ?? 0));
}

/** Geen ruimte voor een volledige back-up: zeggen, en verder met de rest. Losse wijzigingen gaan gewoon naar de opslag. */
export function backupMislukt(cluster: ClusterService, e: Error & { code?: string }) {
  if (e.code !== "ENOSPC") throw e;
  if (cluster.due("backupVol", 3600e3)) cluster.event("snapshot", "Een volledige back-up maken lukt niet: de schijf van de server is te vol", "warn");
}

export async function snapshot(cluster: ClusterService, stores = cluster.stores) {
  await eisPlaatsVoorBackup(cluster);
  const tmpDir = path.join(cluster.dataDir, "tmp");
  fs.mkdirSync(tmpDir, { recursive: true });
  const snap = await makeSnapshot(cluster.db!, cluster.keys.db!, tmpDir);
  let ok = 0;
  for (const s of stores) {
    try {
      await s.put(snap.key, snap.open(), snap.size);
      cluster.storeProgress.set(s.name, Math.max(cluster.storeProgress.get(s.name) ?? 0, snap.seq));
      cluster.metSnapshot.add(s.name);
      ok++;
    } catch (e) {
      cluster.pauseStore(s.name);
      cluster.event("snapshot", `Snapshot naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
    }
  }
  if (ok) {
    cluster.lastSnapshotAt = Date.now();
    cluster.lastSnapshotSeq = snap.seq;
    const mb = snap.plainSize / 1e6;
    cluster.event("snapshot", `Volledige back-up gemaakt (${mb < 1 ? Math.max(1, Math.round(snap.plainSize / 1024)) + " kB" : mb.toFixed(1).replace(".", ",") + " MB"}) in ${ok === 1 ? "1 opslagplaats" : `${ok} opslagplaatsen`}`, "info", { seq: snap.seq, size: snap.size });
  }
  snap.cleanup();
  cluster.uploadedSeq = Math.min(...cluster.stores.map((s) => cluster.storeProgress.get(s.name) ?? 0));
  return snap;
}
