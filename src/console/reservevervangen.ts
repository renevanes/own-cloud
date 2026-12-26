import type { ClusterConfig } from "../cluster/config.js";
import type { ObjectStore } from "../cluster/stores.js";
import { sleep } from "../cluster/adapters/http.js";
import { verseBackup, type Overleg } from "./versebackup.js";

/** Zo groot wordt de schijf van de nieuwe server (GB). Op 25 GB past het terughalen van een volle mailbox nauwelijks naast de oude database. */
export const NIEUWE_SCHIJF = 50;
/** Zo lang moet de server al niets laten horen. */
const STIL_NA = 10 * 60_000;

/**
 * 'reserve-vervangen': een nieuwe server voor een reserve die niet meer te herstellen is. De volgorde houdt alles veilig: eerst een verse
 * volledige back-up, dan een kopie van de oude schijf bij de aanbieder (die blijft staan), dan de nieuwe server. De oude server gaat pas
 * weg als de nieuwe klaar en bij is; dat doet je cloud zelf (de taak 'move').
 */
export async function vervangReserve(o: {
  c: ClusterConfig; met: Overleg; stores: ObjectStore[]; nodeId: string; naar: { provider: string; region: string; size: string; country?: string };
  bewaar(): Promise<number>; log(s: string): void; wachtMs: number; maxWachtMs: number;
}): Promise<{ ipv4: string | null }> {
  const { leaderUrl: url, live } = await o.met.stand(o.c).catch(() => ({ leaderUrl: null, live: null }));
  if (!url || !live) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd");
  type Server = { id: string; status: string; ipv4: string | null; lastContact: number | null; isLeader?: boolean };
  const servers = live.nodes as Server[], oud = servers.find((n) => n.id === o.nodeId);
  if (!oud || oud.isLeader || oud.status !== "ready") throw new Error("Deze server doet al niet meer mee; er is niets veranderd");
  if (Date.now() - (oud.lastContact ?? 0) < STIL_NA) throw new Error("Deze server liet kort geleden nog van zich horen; vervangen is niet nodig");
  if ((live.jobs as { type: string; status: string }[]).some((j) => ["spawn", "move", "remove", "update"].includes(j.type) && ["pending", "running"].includes(j.status))) throw new Error("Je cloud is al met een server bezig; er is niets veranderd");
  if (!(await verseBackup({ c: o.c, met: o.met, stores: o.stores, wachtMs: o.wachtMs, maxWachtMs: Math.min(o.maxWachtMs, 10 * 60_000) }))) throw new Error("Een verse volledige back-up lukte niet; er is niets veranderd");
  o.log("✓ Je hoofdcloud maakte eerst een verse volledige back-up");
  const kopieen = await o.bewaar();
  if (!kopieen) throw new Error("Er kon geen kopie van de oude schijf worden bewaard; de oude server blijft staan");
  o.log("✓ Er is een kopie van de oude schijf bewaard; die blijft staan tot je hem zelf weghaalt");
  const r = await o.met.opdracht(o.c, url, "move", { nodeId: o.nodeId, kind: "data", to: { ...o.naar, kind: "data", disk: NIEUWE_SCHIJF } });
  if (!r.ok || !r.id) throw new Error(`Je cloud nam de opdracht niet aan: ${r.error ?? "?"}`);
  o.log("  Je cloud maakt de nieuwe server en haalt daar alles terug. De oude gaat pas weg als de nieuwe klaar is");
  const bekend = new Set(servers.map((n) => n.id));
  for (const eind = Date.now() + o.maxWachtMs; Date.now() < eind; await sleep(o.wachtMs)) {
    const nu = (await o.met.stand(o.c).catch(() => null))?.live, taak = (nu?.jobs as { id: string; status: string; error: string | null }[] | undefined)?.find((j) => j.id === r.id);
    if (taak?.status === "failed") throw new Error(`Vervangen lukte niet: ${taak.error}. De oude server staat er nog.`);
    if (taak?.status === "done") { o.log("✓ De nieuwe server is klaar en bij; de oude is weg"); return { ipv4: (nu.nodes as Server[]).find((n) => !bekend.has(n.id) && n.status === "ready")?.ipv4 ?? null }; }
  }
  throw new Error("De nieuwe server is nog niet klaar; je cloud gaat vanzelf door. Kies over een kwartier 'status'.");
}
