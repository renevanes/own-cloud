/**
 * Een dataserver een schone schijf geven op dezelfde plek, dus met hetzelfde IP-adres (taak 'move' met `zelfde: true`). Voor als de schijf
 * volloopt met iets waar de cloud zelf niet bij kan, of als de inrichting van de server verouderd is.
 *
 * De oude schijf blijft los bij de aanbieder bewaard. Tot de nieuwe erin zit, telt de server gewoon als de oude; lukt het vervangen niet, of
 * komt hij met de nieuwe schijf niet op tijd bij, dan gaat de oude terug. Gaat het om de leider, dan geeft die eerst de leiding door.
 */
import crypto from "node:crypto";
import { sealJson } from "./crypto.js";
import { startvak } from "./config.js";
import { userData } from "./cloudinit.js";
import { opvolger } from "./opvolger.js";
import { place } from "./places.js";
import { startOpslag } from "./startopslag.js";
import type { ClusterService, NodeRow } from "./service.js";
import { fetchNodeInfo } from "./updates.js";

type Stand = Record<string, any>;
type Uitkomst = { state?: Stand; done?: boolean; fail?: string } | void;
type Images = Partial<Parameters<typeof userData>[1]>;
/** Wat er bij de aanbieder loopt duurt minuten. Dat houdt de andere taken van de leider niet op. */
const bezig = new Map<string, { klaar: boolean; fout?: string }>();
const start = (id: string, werk: () => Promise<unknown>) => {
  const w: { klaar: boolean; fout?: string } = { klaar: false };
  bezig.set(id, w);
  void werk().catch((e) => { w.fout = (e as Error).message; }).finally(() => { w.klaar = true; });
};

/** Zo heet de bewaarde schijf bij de aanbieder ('oude-schijf-weg' zoekt op deze naam). */
export const oudeSchijf = (cluster: string) => `${cluster} oude schijf`;
export const WACHT_OP_NIEUWE = 45 * 60_000;
/** Zoveel bestanden mogen nog onderweg zijn naar de reserve: nieuwe komen er altijd bij, en die staan ook in de opslag. */
export const MAG_MISSEN = 20;

export async function zelfdeServer(svc: ClusterService, p: Stand, s: Stand, jobId: string, images: (store: ClusterService["stores"][number], nodeId: string) => Promise<Images>, nu = Date.now()): Promise<Uitkomst> {
  const db = svc.db!, rij = (id: string) => db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  const zet = (id: string, status: string) => db.prepare("UPDATE nodes SET status = ?, updated = ?, server_id = CASE WHEN ? = 'failed' THEN NULL ELSE server_id END WHERE id = ?").run(status, Date.now(), status, id);
  const oud = rij(p.nodeId);
  if (!oud?.server_id) return { fail: "onbekende server" };
  const prov = svc.provider(oud.provider), server = oud.server_id;
  if (!prov.rebuild || !prov.restoreDisk || !prov.schijf) return { fail: "deze aanbieder kan de schijf niet vervangen" };

  if (!s.step) {
    if (oud.status !== "ready" || oud.kind !== "data") return { fail: "alleen een server die meedoet kan een schone schijf krijgen" };
    // Wie overblijft moet alles hebben; de hoofdcloud geeft eerst de leiding door en de nieuwe leider gaat verder met deze taak.
    const ander = oud.id === svc.self.id ? opvolger(svc) : null;
    if (ander === undefined) return { fail: "er is geen reserve die het werk kan overnemen" };
    if (ander) {
      const info = await fetchNodeInfo(svc, ander).catch(() => null), mist = (info?.mist ?? Infinity) - (info?.kwijt ?? 0), keer = (s.keer ?? 0) + 1;
      if (mist > MAG_MISSEN) return { fail: "de reserve heeft nog niet al je bestanden; probeer het later opnieuw" };
      if (keer > 5) return { fail: "de reserve nam de leiding niet over; er is niets veranderd" };
      svc.event("transfer", `Leiding naar ${place(ander)}, zodat ${place(oud)} een schone schijf kan krijgen`);
      db.prepare("UPDATE cluster_jobs SET state = ? WHERE id = ?").run(JSON.stringify({ ...s, keer }), jobId);
      await svc.raft.transferTo(ander.id);
      return;
    }
    const schijf = await prov.schijf(server), token = crypto.randomBytes(32).toString("hex"), nodeId = `n-${crypto.randomBytes(3).toString("hex")}`;
    db.prepare(`INSERT INTO nodes (id, name, kind, provider, region, size, status, join_token_hash, created, updated) VALUES (?, ?, 'data', ?, ?, ?, 'provisioning', ?, ?, ?)`)
      .run(nodeId, nodeId, oud.provider, oud.region, oud.size, crypto.createHash("sha256").update(token).digest("hex"), nu, nu);
    svc.event("node", `${place(oud)} krijgt een schone schijf, op hetzelfde adres. De oude blijft bewaard`);
    return { state: { step: "schijf", nodeId, token, schijf, begonnen: nu } };
  }

  const nieuw = rij(s.nodeId);
  if (!nieuw) return { fail: "node verdwenen uit register" };
  const mislukt = (waarom: string) => { zet(nieuw.id, "failed"); bezig.delete(jobId); return { fail: waarom, state: { ...s, token: undefined } }; };

  if (s.step === "schijf") {
    let w = bezig.get(jobId);
    if (!w) {
      const zit = await prov.schijf(server).catch(() => null);
      if (zit === s.schijf) {
        const store = await startOpslag(svc.stores, nieuw.id, svc.opslagStil), sleutel = `bootstrap/${nieuw.id}.enc`;
        const conf = svc.nodeConfig({ id: nieuw.id, kind: "data", provider: oud.provider, clusterUrl: oud.cluster_url!, apiUrl: oud.api_url ?? undefined, ipv4: oud.ipv4 ?? undefined, ipv6: oud.ipv6 ?? undefined }, s.token);
        (conf as { selfInfo?: unknown }).selfInfo = { provider: oud.provider, region: oud.region, size: oud.size, serverId: server, country: oud.country };
        await store.put(sleutel, sealJson(svc.bootstrapKey(s.token), conf, startvak(conf)));
        const script = userData(svc.cfg, { nodeId: nieuw.id, kind: "data", bootstrapUrl: store.presignGet(sleutel, 7200), joinToken: s.token, ...(await images(store, nieuw.id)) });
        start(jobId, async () => {
          const los = await prov.rebuild!(server, nieuw.id, script);
          await prov.renameDisk?.(los, oudeSchijf(svc.cfg.cluster)).catch((e) => console.error("oude schijf een naam geven:", (e as Error).message));
        });
      } else {
        // De leider is tussendoor opnieuw gestart. Zit de nieuwe schijf er al in, dan gaat het gewoon verder; zit er niets in, dan gaat de oude terug.
        start(jobId, async () => {
          if (!zit) { await prov.restoreDisk!(server, s.schijf); throw new Error("het vervangen werd onderbroken"); }
          await prov.power?.((await prov.opAdres?.(server)) ?? server, true);
          await prov.renameDisk?.(s.schijf, oudeSchijf(svc.cfg.cluster));
        });
      }
      w = bezig.get(jobId)!;
    }
    if (!w.klaar) return;
    if (w.fout) return mislukt(`${w.fout}. De oude schijf hoort er weer in te zitten`);
    const serverNu = (await prov.opAdres?.(server)) ?? server; // even geen antwoord: volgende keer opnieuw
    bezig.delete(jobId);
    db.transaction(() => {
      db.prepare("UPDATE nodes SET server_id = ?, ipv4 = ?, ipv6 = ?, country = ?, cluster_url = ?, api_url = ?, monthly_cost = ?, updated = ? WHERE id = ?")
        .run(serverNu, oud.ipv4, oud.ipv6, oud.country, oud.cluster_url, oud.api_url, (oud as { monthly_cost?: number | null }).monthly_cost ?? null, Date.now(), nieuw.id);
      zet(oud.id, "removed");
    })();
    svc.manifestDirty = true;
    return { state: { ...s, step: "wacht", sinds: Date.now() } };
  }

  if (s.step === "wacht") {
    if (nieuw.status === "ready") {
      if (prov.naRebuild) await prov.naRebuild(server, oudeSchijf(svc.cfg.cluster));
      svc.dnsDirty = svc.manifestDirty = true;
      return { done: true, state: { ...s, token: undefined } };
    }
    if (nu - s.sinds > WACHT_OP_NIEUWE) return { state: { ...s, step: "terug" } };
    return;
  }

  if (s.step === "terug") {
    if (!bezig.has(jobId)) start(jobId, () => prov.restoreDisk!(server, s.schijf));
    const w = bezig.get(jobId)!;
    if (!w.klaar) return;
    if (w.fout) { bezig.delete(jobId); throw new Error(`De oude schijf terugzetten lukte niet: ${w.fout}`); }
    db.transaction(() => { zet(nieuw.id, "failed"); zet(oud.id, "ready"); })();
    bezig.delete(jobId);
    svc.manifestDirty = svc.dnsDirty = true;
    return { fail: "de server kwam met de schone schijf niet op tijd bij; de oude schijf zit er weer in", state: { ...s, token: undefined } };
  }
}
