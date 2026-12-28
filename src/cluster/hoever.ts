/**
 * Een server krijgt de leiding: hoe ver is elke opslag? Daar gaat hij verder met wegschrijven. Alle opslag tegelijk, en op een die niet
 * antwoordt wacht hij niet lang: valt met de vorige server ook de opslag daar weg, dan moet je cloud juist meteen verder. Antwoordt zo'n opslag
 * later alsnog, dan telt hij vanaf dat moment weer mee.
 */
import { sleep } from "./adapters/http.js";
import { aaneenTot, listChain } from "./backup.js";
import type { ClusterService } from "./service.js";
import type { ObjectStore } from "./stores.js";

const GEDULD = 15_000;

/** Geeft of er zeker nog nergens een volledige back-up staat. `mijn`: tot waar deze server zelf is; wat verder is, komt van een afgezette leider. */
export async function hoeVer(svc: ClusterService, mijn: number, geduld = GEDULD): Promise<boolean> {
  let back = false, laat = false;
  const kijk = async (s: ObjectStore) => {
    const keten = await listChain(s), { snapshots } = keten, tot = Math.min(aaneenTot(keten), mijn);
    if (!svc.raft.isLeader()) return;
    if (snapshots.length) {
      back = true;
      svc.lastSnapshotAt = Math.max(svc.lastSnapshotAt, ...snapshots.map((x) => x.ts));
      svc.lastSnapshotSeq = Math.max(svc.lastSnapshotSeq, ...snapshots.map((x) => x.seq));
    }
    svc.storeProgress.set(s.name, Math.max(tot, svc.storeProgress.get(s.name) ?? 0)); svc.storeFout.delete(s.name);
  };
  await Promise.all(svc.stores.map(async (s) => {
    svc.storeProgress.delete(s.name);
    const mis = (e: Error) => {
      if (!svc.raft.isLeader() || svc.storeProgress.get(s.name)) return;
      svc.storeProgress.set(s.name, 0); svc.pauseStore(s.name, e);
      svc.event("store", `Opslag ${s.name} onbereikbaar: ${e.message}`, "warn");
    };
    const klaar = kijk(s).then(() => true, (e) => { try { mis(e as Error); } catch { /* de leiding is net weg */ } return true; });
    if (await Promise.race([klaar, sleep(geduld).then(() => false)])) return;
    laat = true; svc.storeProgress.set(s.name, 0); svc.pauseStore(s.name, new Error("timeout"));
  }));
  return !back && !laat;
}
