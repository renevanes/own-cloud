/**
 * Gaan slapen mag je cloud nooit laten hangen. Vanaf het begin kan niemand meer iets opslaan, dus: neemt een opslag nu niets aan, dan begint het
 * niet, en schiet het wegschrijven een kwartier niet op, dan stopt het en gaat alles weer open. Slapen met minder kopieën dan je hebt gekozen
 * doet je cloud niet vanzelf: je servers gaan weg, dus wat in je opslag staat is dan alles.
 */
import { lastSeq } from "./changelog.js";
import type { ClusterService } from "./service.js";

const STIL = () => (process.env.CLUSTER_FAST === "1" ? 6000 : 15 * 60_000);
const namen = (l: string[]) => l.join(" en ");

/** Waarom slapen nu niet kan, of null. */
export function kanNietSlapen(svc: ClusterService): string | null {
  if (!svc.stores.length) return "er is geen opslag om je gegevens in te bewaren";
  const stil = svc.stores.map((s) => s.name).filter((n) => svc.opslagStil(n));
  return stil.length ? `opslag ${namen(stil)} neemt nu niets aan. Probeer het later nog eens, of koppel die opslag los` : null;
}

interface Voortgang { stand?: string; sinds?: number }
/** Hoe ver het wegschrijven is. `wacht`: bestanden die alleen op een andere server staan. */
export function wegschrijven(svc: ClusterService, was: Voortgang, wacht: number, nu = Date.now()): { klaar: true } | { fail: string } | { state: Required<Voortgang> } {
  const seq = lastSeq(svc.db!), achter = svc.stores.filter((s) => (svc.storeProgress.get(s.name) ?? 0) < seq).map((s) => s.name), rij = svc.blobQueueLength();
  if (!achter.length && !rij && !wacht) return { klaar: true };
  const stand = JSON.stringify([rij, wacht, ...svc.stores.map((s) => svc.storeProgress.get(s.name) ?? 0)]), sinds = stand === was.stand ? was.sinds ?? nu : nu;
  if (nu - sinds > STIL()) return { fail: achter.length ? `opslag ${namen(achter)} neemt niets meer aan` : `er wachten nog ${rij || wacht} bestanden die niet in al je opslag komen` };
  return { state: { stand, sinds } };
}

/** Het slapen ging niet door: iedereen mag weer opslaan, en servers die er nog zijn doen weer mee. */
export async function wakker(svc: ClusterService, nu = Date.now()) {
  const db = svc.db!;
  db.prepare("UPDATE settings SET value = 'awake' WHERE key = 'cluster_mode'").run();
  for (const n of svc.nodes("status = 'removing'")) {
    if (nu - (svc.raft.peers.get(n.id)?.lastContact ?? 0) < 60_000) db.prepare("UPDATE nodes SET status = 'syncing', updated = ? WHERE id = ?").run(nu, n.id);
    else { const { createJob } = await import("./jobs.js"); createJob(svc, "remove", { nodeId: n.id }); }
  }
  svc.dnsDirty = svc.manifestDirty = true;
  svc.event("sleep", "Slapen ging niet door. Je cloud werkt gewoon verder", "warn");
}
