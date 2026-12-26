import type { ClusterConfig } from "../cluster/config.js";
import type { ObjectStore } from "../cluster/stores.js";
import type { NodeInfo } from "../cluster/updates.js";
import { sleep } from "../cluster/adapters/http.js";
import { verseBackup, type Overleg } from "./versebackup.js";

type Server = { id: string; kind: string; status: string; lastContact: number | null; isLeader?: boolean };
type Taak = { id: string; type: string; status: string; error: string | null };

/**
 * 'reserve-schone-schijf': de reserve bij UpCloud krijgt op hetzelfde adres een schone schijf met de nieuwste inrichting. De oude blijft los
 * bewaard tot 'oude-schijf-weg'. Alleen als alles gezond is en bezoekers je hoofdcloud ook zonder de reserve kunnen vinden.
 */
export async function schoneSchijf(o: {
  c: ClusterConfig; met: Overleg; stores: ObjectStore[]; nodeId: string; info(url: string): Promise<NodeInfo>; dnsKlopt(): Promise<boolean>; losseSchijven(): Promise<string[]>;
  log(s: string): void; wachtMs: number; maxWachtMs: number;
}): Promise<void> {
  const { leaderUrl: url, live } = await o.met.stand(o.c).catch(() => ({ leaderUrl: null, live: null }));
  if (!url || !live) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd");
  // Een oudere versie zou de server vervangen door een nieuwe, met een ander adres.
  if (!(await o.info(url)).features?.includes("schone-schijf")) throw new Error("Je cloud draait nog een versie die dit niet kan. Wacht tot hij is bijgewerkt; er is niets veranderd.");
  const servers = live.nodes as Server[], reserve = servers.find((n) => n.id === o.nodeId);
  if (!reserve || reserve.isLeader || reserve.status !== "ready") throw new Error("De reserve doet nu niet gewoon mee; er is niets veranderd");
  const stil = servers.filter((n) => !n.isLeader && (n.status !== "ready" || Date.now() - (n.lastContact ?? 0) > 60_000));
  if (stil.length) throw new Error("Niet al je servers antwoorden nu; er is niets veranderd");
  if ((live.jobs as Taak[]).some((j) => ["spawn", "move", "remove", "update"].includes(j.type) && ["pending", "running"].includes(j.status))) throw new Error("Je cloud is al met een server bezig; er is niets veranderd");
  if (!(await o.dnsKlopt())) throw new Error("De DNS-regel van je domein wijst nog niet naar je hoofdcloud. Zonder de reserve is je cloud dan niet te bereiken. Pas die eerst aan; er is niets veranderd.");
  if ((await o.losseSchijven()).length) throw new Error("Er staat nog een oude schijf van de vorige keer. Kies eerst 'oude-schijf-weg'.");
  if (!(await verseBackup({ c: o.c, met: o.met, stores: o.stores, wachtMs: o.wachtMs, maxWachtMs: Math.min(o.maxWachtMs, 10 * 60_000) }))) throw new Error("Een verse volledige back-up lukte niet; er is niets veranderd");
  o.log("✓ Je hoofdcloud maakte eerst een verse volledige back-up");
  const r = await o.met.opdracht(o.c, url, "move", { nodeId: o.nodeId, kind: "data", zelfde: true });
  if (!r.ok || !r.id) throw new Error(`Je cloud nam de opdracht niet aan: ${r.error ?? "?"}`);
  o.log("  De reserve krijgt nu een schone schijf en haalt daarna alles terug. Je hoofdcloud werkt door");
  for (const eind = Date.now() + o.maxWachtMs; Date.now() < eind; await sleep(o.wachtMs)) {
    const taak = ((await o.met.stand(o.c).catch(() => null))?.live?.jobs as Taak[] | undefined)?.find((j) => j.id === r.id);
    if (taak?.status === "failed") throw new Error(`Het lukte niet: ${taak.error}`);
    if (taak?.status === "done") {
      o.log("✓ De reserve heeft een schone schijf en is weer bij, op hetzelfde adres");
      o.log("○ De oude schijf is bewaard en kost geld tot je 'oude-schijf-weg' kiest.");
      return;
    }
  }
  throw new Error("De reserve is nog niet klaar; je cloud gaat vanzelf door. Kies over een kwartier 'status'.");
}
