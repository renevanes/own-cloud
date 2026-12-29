/**
 * Eén server opnieuw starten omdat de eigenaar daarom vraagt (Alle onderdelen). Er wordt niets gewist: de aanbieder zet de machine uit en weer aan.
 * Een server die uit zichzelf niet meer antwoordt, start stil.ts opnieuw.
 *
 * Is het de hoofdserver en is er een reserve, dan neemt die het eerst over; de nieuwe leider gaat verder met deze opdracht. Klaar is hij pas als de
 * machine zelf zegt dat hij na de vraag is opgestart: een server die de hele tijd gewoon antwoordde, is niet opnieuw gestart.
 */
import os from "node:os";
import { isNotLeader } from "./fence.js";
import { statusVan } from "./onderdelen/soorten.js";
import { opvolger } from "./opvolger.js";
import { place } from "./places.js";
import type { ClusterService, NodeRow } from "./service.js";
import { featureMissing, FEATURES, fetchNodeInfo, nogKoud } from "./updates.js";

const KENMERK = "herstart-v1";
FEATURES.push(KENMERK);
const MIN = 60_000, VERS = 30_000;
/** Zo lang mag het duren. Een grote server met veel gegevens is er na een paar minuten weer. */
export const HERSTART_MAX = 15 * MIN;

/** Te vervangen in tests. `aan`: sinds wanneer deze machine aan staat. */
export const machine = { aan: async (svc: ClusterService, n: NodeRow): Promise<number | null> => (n.id === svc.self.id ? Date.now() - os.uptime() * 1000 : (await fetchNodeInfo(svc, n).catch(() => null))?.aan ?? null) };

const LEVEND = "status IN ('syncing','ready')";
const bij = (svc: ClusterService, n: NodeRow) => (n.provider !== "manual" && n.server_id && svc.cfg.providers[n.provider] ? svc.provider(n.provider) : null);
/** Kan de aanbieder dit, en heeft je cloud er de sleutel voor? */
export const kanHerstart = (svc: ClusterService, n: NodeRow) => { try { return !!bij(svc, n)?.restart; } catch { return false; } };
/** Een andere server die nu niets laat horen. Dan start je er niet nog een opnieuw: samen kan dat je cloud stilleggen. */
const stille = (svc: ClusterService, n: NodeRow, nu: number) => svc.nodes(LEVEND).find((x) => x.id !== n.id && x.id !== svc.self.id && nu - (svc.raft.peers.get(x.id)?.lastContact ?? 0) > VERS);

/** Waarom het nu niet kan, in een zin. null = het kan. */
export function waaromNiet(svc: ClusterService, n: NodeRow, nu = Date.now()): string | null {
  if (n.status !== "ready") return "Deze server doet nog niet mee. Wacht tot hij klaar is.";
  if (!kanHerstart(svc, n)) return "Je cloud kan deze server niet zelf opnieuw starten. Doe het bij de aanbieder.";
  if (featureMissing(svc, KENMERK)) return "Dit kan zodra al je servers zijn bijgewerkt.";
  if (svc.getSetting("cluster_mode") === "sleeping") return "Je cloud slaapt. Maak hem eerst wakker.";
  if (svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type != 'drill'").get()) return "Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.";
  const stil = stille(svc, n, nu);
  return stil ? `${place(stil)} geeft nu geen antwoord. Wacht tot die server weer meedoet.` : null;
}

export async function herstartStap(svc: ClusterService, p: Record<string, any>, s: Record<string, any>, id: string, nu = Date.now()): Promise<{ state?: Record<string, unknown>; done?: boolean; fail?: string } | void> {
  const n = svc.nodes(LEVEND).find((x) => x.id === p.nodeId);
  if (!n) return { fail: "Deze server doet niet meer mee." };
  if (!s.gevraagd) {
    const prov = bij(svc, n);
    if (!prov?.restart) return { fail: "Je cloud kan deze server niet zelf opnieuw starten." };
    // Net leider geworden, of een reserve die nog opwarmt: even wachten, maar niet eindeloos.
    const wacht = (max: number, reden: string) => (nu - (s.sinds ?? nu) > max ? { fail: `${reden} Er is niets opnieuw gestart.` } : { state: { ...s, sinds: s.sinds ?? nu } });
    const stil = stille(svc, n, nu);
    if (stil) return wacht(2 * MIN, `${place(stil)} geeft nu geen antwoord.`);
    if (n.id === svc.self.id) {
      const target = opvolger(svc, { alleenLevend: true, nu }), keer = (s.keer ?? 0) + 1;
      if (target) {
        if (keer > 5) return { fail: `${place(target)} nam de leiding niet over. Er is niets opnieuw gestart.` };
        if (await nogKoud(svc, target)) return wacht(HERSTART_MAX, `${place(target)} is nog niet klaar om het over te nemen.`);
        svc.event("transfer", `${place(target)} neemt het werk over, zodat ${place(n)} opnieuw kan starten`);
        // Gelukt: de nieuwe leider gaat verder met deze opdracht.
        if (await svc.raft.transferTo(target.id) || !svc.raft.isLeader()) return;
        return { state: { ...s, keer } };
      }
      // Je cloud is zo even weg. Dan staat er straks geen storing in het overzicht (bewaking.ts).
      svc.setSettingRaw("bewaking_herstart", String(nu));
    }
    // Eerst vastleggen, dan pas vragen: start deze server zelf opnieuw, dan vraagt hij het daarna niet nog eens.
    const met = { ...s, gevraagd: nu };
    svc.db!.prepare("UPDATE cluster_jobs SET state = ?, status = 'running', updated = ? WHERE id = ?").run(JSON.stringify(met), nu, id);
    try {
      await prov.restart(n.server_id!, s.mis > 1);
    } catch (e) {
      if (isNotLeader(e)) throw e;
      const mis = (s.mis ?? 0) + 1, status = statusVan(e);
      if (status === 401 || status === 403) return { fail: "De sleutel van je aanbieder mag geen servers opnieuw starten." };
      // Staat hij helemaal uit, dan is aanzetten wat hij nodig heeft.
      if (!(prov.power && await prov.power(n.server_id!, true).then(() => true, () => false))) return mis >= 3 ? { fail: `De aanbieder kon de server niet opnieuw starten. ${(e as Error).message}` } : { state: { ...s, mis } };
    }
    svc.event("node", `${place(n)} start opnieuw, omdat je daarom vroeg`);
    return { state: met };
  }
  const sinds = nu - s.gevraagd, aan = await machine.aan(svc, n);
  // De klokken van twee servers lopen nooit precies gelijk.
  if (aan !== null && aan > s.gevraagd - 5000) return { done: true };
  if (sinds > HERSTART_MAX) return { fail: aan === null ? `${place(n)} geeft na een kwartier nog geen antwoord. Je cloud probeert hem zelf weer op gang te helpen.` : `De aanbieder startte ${place(n)} niet opnieuw. De server werkt gewoon door.` };
}
