/** Wijzigingen en volledige back-ups naar de opslag, en opslag koppelen of loslaten. */
import path from "node:path";
import fs from "node:fs";
import type { ObjectStore, StoreConfig } from "../stores.js";
import { geenLeider } from "../fence.js";
import { entriesAfter, lastSeq } from "../changelog.js";
import { lijsten, tempo } from "../verdelen.js";
import { laagVan } from "../lagen.js";
import { SEGMENT_MAX } from "../inhalen.js";
import { perPlek } from "../backupdoelen.js";
import { createJob } from "../jobs.js";
import { heeftInhoud } from "../testuitslag.js";
import { makeSnapshot, uploadSegment } from "../backup.js";
import { vergeetInhoud } from "../backupkaart.js";
import { keuzes, schemaVoor } from "../backupkeuzes.js";
import { soortNaam } from "../bewaarschema.js";
import { totWaar } from "../snoeien.js";
import { eisPlaatsVoorBackup } from "../schijfwacht.js";
import type { ClusterService } from "../service.js";

/**
 * Een extra back-up of werkopslag koppelen (of de sleutel ervan vernieuwen), met behoud van alle andere opslag. Nog eens met dezelfde
 * gegevens: dan verandert er niets en zie je alleen hoe ver de back-up is.
 */
export async function linkBackup(cluster: ClusterService, store: StoreConfig) {
  if (!cluster.raft.isLeader() || !cluster.db) throw geenLeider();
  const cur = cluster.cfg.stores.find((s) => s.name === store.name);
  if (cur && cur.purpose !== store.purpose) throw new Error("Er is al een andere opslag met deze naam");
  if (!cur || JSON.stringify(Object.entries(cur).sort()) !== JSON.stringify(Object.entries(store).sort())) {
    const stores = [...cluster.cfg.stores.filter((s) => s.name !== store.name), store];
    await cluster.zetBeheer({ stores });
    cluster.manifestDirty = true;
    cluster.event("config", store.purpose === "replica" ? (cur ? "Werkopslag bijgewerkt" : "Werkopslag gekoppeld") : cur ? "Extra back-up bijgewerkt" : "Extra back-up gekoppeld");
  }
  const lag = Math.max(0, lastSeq(cluster.db) - (cluster.storeProgress.get(store.name) ?? 0));
  // Wacht een bestand alleen nog op een andere opslag, dan is deze back-up wel compleet.
  const files = cluster.blobQueueLength() && !(await blobsIn(cluster, cluster.stores.filter((s) => s.name === store.name))) ? cluster.blobQueueLength() : 0;
  return { ok: true, lag, files, complete: lag === 0 && files === 0 && !cluster.fetchQueue.size && !cluster.toCheck.has(store.name) };
}

/**
 * Een opslagplaats niet meer gebruiken. Er wordt niets gewist, en het kan alleen als alles al in minstens twee andere staat. Koos de
 * eigenaar in het profiel voor één back-up, dan is één andere genoeg (`over`); dan staat ook elk bestand nog op deze server. Uit minstens één
 * die blijft moet je cloud bewezen terug te halen zijn; een test buiten je cloud telt daarvoor niet.
 */
export async function unlinkStore(cluster: ClusterService, name: string, over: 1 | 2 = 2): Promise<{ ok: boolean; /** Er loopt eerst een test van een back-up die blijft. */ test?: boolean }> {
  if (!cluster.raft.isLeader() || !cluster.db) throw geenLeider();
  if (!cluster.cfg.stores.some((s) => s.name === name)) return { ok: true };
  // Een bestand telt pas als het in álle opslag staat; de lijst met wachtende bestanden is dus streng genoeg.
  const vol = cluster.cfg.stores.filter((s) => s.name !== name && !cluster.toCheck.has(s.name) && (cluster.storeProgress.get(s.name) ?? 0) >= lastSeq(cluster.db!));
  const bestanden = cluster.blobQueueLength() ? await blobsElders(cluster, name) : true;
  if (vol.length < over || (over === 1 && cluster.elders.lijst.length > 0) || !bestanden || cluster.fetchQueue.size) return { ok: false };
  // Er moet een opslag overblijven die alles meteen kan geven, op wat iemand zelf in het diepe archief zette na.
  const lijst = await lijsten(cluster), keus = tempo(cluster);
  if (!vol.some((s) => { const l = lijst.get(s.name); return l && ![...l].some(([rel, o]) => laagVan(o.klasse) === "archief" && !keus(rel)?.diep); })) return { ok: false };
  // En eentje waaruit echt alles een keer terugkwam. Is dat nog niet zo, dan is die test nu aan de beurt.
  if (heeftInhoud(cluster.db)) {
    const proef = perPlek(cluster, "terug").filter((p) => vol.some((s) => s.name === p.store));
    if (!proef.some((p) => p.laatst?.uit === "goed")) { createJob(cluster, "drill", { stores: [proef[0].store] }); return { ok: false, test: true }; }
  }
  await cluster.zetBeheer({ stores: cluster.cfg.stores.filter((s) => s.name !== name) });
  cluster.manifestDirty = true;
  cluster.event("config", "Een opslagplaats wordt niet meer gebruikt");
  return { ok: true };
}

/** Staan de wachtende bestanden in alle opslag behalve `name`? Dan wachten ze alleen nog op die ene. */
export const blobsElders = (cluster: ClusterService, name: string) => blobsIn(cluster, cluster.stores.filter((s) => s.name !== name));
async function blobsIn(cluster: ClusterService, stores: ClusterService["stores"]) {
  const rels = (cluster.db!.prepare("SELECT rel FROM blob_queue LIMIT 5001").all() as { rel: string }[]).map((r) => r.rel);
  // Staat een eigen machine al dagen uit, dan wachten er veel. Daarom twintig tegelijk.
  if (rels.length > 5000) return false;
  try {
    for (const s of stores) for (let i = 0; i < rels.length; i += 20) if (!(await Promise.all(rels.slice(i, i + 20).map((rel) => s.head(`blobs/${rel}`)))).every(Boolean)) return false;
    return true;
  } catch { return false; }
}

/**
 * `upTo`: stop zodra één opslag tot en met deze wijziging bij is (voor het bevestigen van een schrijfactie). In één stuk past maar een deel, dus dan
 * gaat het door zolang er iets bij komt en `door` het goed vindt. Zonder `upTo` is het één stuk per keer. `stores`: alleen deze.
 */
export async function uploadSegments(cluster: ClusterService, upTo?: number, stores = cluster.stores, door: () => boolean = () => false) {
  const order = [...stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"));
  const ver = (s: ObjectStore) => cluster.storeProgress.get(s.name) ?? 0, bij = () => upTo !== undefined && order.some((s) => ver(s) >= upTo);
  for (let verder = true; verder;) {
    verder = false;
    // Om de beurt een stuk, zodat een opslag die bijna bij is niet wacht op een die ver achterloopt.
    for (const s of order) {
      if (bij()) break;
      if (upTo === undefined && cluster.paused(s.name)) continue;
      const van = ver(s);
      await stukNaar(cluster, s);
      if (ver(s) > van) verder = true;
    }
    verder &&= upTo !== undefined && !bij() && door();
  }
  cluster.uploadedSeq = totWaar(cluster.stores.map(ver), lastSeq(cluster.db!));
}

/** Het volgende stuk wijzigingen naar één opslag, of een volledige back-up als er een gat in zit. */
async function stukNaar(cluster: ClusterService, s: ObjectStore) {
  const db = cluster.db!, from = cluster.storeProgress.get(s.name) ?? 0, eerste = entriesAfter(db, from, 1)[0];
  if (!eerste && (from > 0 || !lastSeq(db))) return;
  if (!from || eerste.seq !== from + 1) {
    // Lege opslag, of onze log begint later dan wat deze opslag mist: maak een snapshot, dat vult het gat.
    await cluster.snapshot([s]).catch((e) => { backupMislukt(cluster, e); cluster.pauseStore(s.name, e); });
    return;
  }
  // Wat naar een bestand verwijst dat nog alleen hier staat, wacht daarop (bestandeerst.ts).
  const entries = cluster.eerst.wijzigingen(from, SEGMENT_MAX);
  if (!entries.length) return;
  const err = (await uploadSegment([s], cluster.keys.db!, entries)).get(s.name);
  if (err) {
    cluster.pauseStore(s.name, err);
    if (cluster.due(`storeErr:${s.name}`, 10 * 60_000)) cluster.event("store", `Upload naar ${s.name} mislukt: ${err.message}`, "warn");
    return;
  }
  // De hoofdlus en het bevestigen kunnen hetzelfde wegbrengen: wat later klaar is, zet de stand niet terug.
  cluster.storeProgress.set(s.name, Math.max(cluster.storeProgress.get(s.name) ?? 0, entries[entries.length - 1].seq)); cluster.storeFout.delete(s.name);
}

/** Geen ruimte voor een volledige back-up: zeggen, en verder met de rest. Losse wijzigingen gaan gewoon naar de opslag. */
export function backupMislukt(cluster: ClusterService, e: Error & { code?: string }) {
  if (e.code !== "ENOSPC") throw e;
  if (cluster.due("backupVol", 3600e3)) cluster.event("snapshot", "Een volledige back-up maken lukt niet: de schijf van de server is te vol", "warn");
}

/** Eén tegelijk: elke volledige back-up zet eerst een kopie van de hele database op de schijf. */
const bezig = new WeakMap<ClusterService, Promise<unknown>>();
export async function eenTegelijk<T>(cluster: ClusterService, doe: () => Promise<T>): Promise<T> {
  const vorige = bezig.get(cluster) ?? Promise.resolve(), deze = vorige.catch(() => {}).then(doe);
  bezig.set(cluster, deze);
  return deze;
}
export const snapshot = (cluster: ClusterService, stores = cluster.stores) => eenTegelijk(cluster, () => maakSnapshot(cluster, stores));

/** Een volledige back-up op de schijf van deze server, voor zolang `doe` ermee bezig is. */
export async function verseBackup<T>(cluster: ClusterService, doe: (snap: Awaited<ReturnType<typeof makeSnapshot>>) => Promise<T>): Promise<T> {
  await eisPlaatsVoorBackup(cluster);
  const tmpDir = path.join(cluster.dataDir, "tmp");
  fs.mkdirSync(tmpDir, { recursive: true });
  const snap = await makeSnapshot(cluster.db!, cluster.keys.db!, tmpDir);
  // Een server die hiervan terugkomt moet alle bestanden kunnen vinden: eerst die, dan de back-up. Lukt dat niet, dan liever deze dan geen.
  if (!(await cluster.kopie.alles(60_000))) console.warn("back-up: nog niet elk bestand staat op een tweede plek");
  try { return await doe(snap); } finally { await snap.cleanup(); }
}

const maakSnapshot = (cluster: ClusterService, stores: ClusterService["stores"]) => verseBackup(cluster, async (snap) => {
  const keuze = keuzes(cluster);
  let ok = 0;
  // Wat het nu doet eerst: hangt er een, dan staat de back-up intussen al op de andere plekken.
  for (const s of [...stores].sort((a, b) => Number(cluster.storeFout.has(a.name)) - Number(cluster.storeFout.has(b.name)))) {
    try {
      // De soort opslag die de eigenaar voor nieuwe back-ups koos; in een werkopslag altijd de gewone.
      await s.put(snap.key, snap.open(), snap.size, s.purpose === "backup" ? soortNaam(s.config, schemaVoor(keuze, s.config).kort) : undefined);
      cluster.storeProgress.set(s.name, Math.max(cluster.storeProgress.get(s.name) ?? 0, snap.seq));
      cluster.metSnapshot.add(s.name); cluster.storeFout.delete(s.name);
      ok++;
    } catch (e) {
      cluster.pauseStore(s.name, e as Error);
      cluster.event("snapshot", `Snapshot naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
    }
  }
  if (ok) {
    cluster.lastSnapshotAt = Date.now();
    cluster.lastSnapshotSeq = snap.seq;
    const mb = snap.plainSize / 1e6;
    cluster.event("snapshot", `Volledige back-up gemaakt (${mb < 1 ? Math.max(1, Math.round(snap.plainSize / 1024)) + " kB" : mb.toFixed(1).replace(".", ",") + " MB"}) in ${ok === 1 ? "1 opslagplaats" : `${ok} opslagplaatsen`}`, "info", { seq: snap.seq, size: snap.size });
  }
  vergeetInhoud(cluster);
  cluster.uploadedSeq = totWaar(cluster.stores.map((s) => cluster.storeProgress.get(s.name) ?? 0), lastSeq(cluster.db!));
  return snap;
});
