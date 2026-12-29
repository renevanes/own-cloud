/**
 * Een back-up uit het archief halen. Dat duurt bij de aanbieder een paar minuten tot een dag en kost iets per GB; daarna is hij zeven dagen gewoon te lezen.
 * Of hij er al uit is zegt de aanbieder niet vanzelf: we proberen hem te openen.
 */
import { inhoud } from "../cluster/backupkaart.js";
import type { ClusterService } from "../cluster/service.js";
import { InArchief, kenmerk, type ObjectStore } from "../cluster/stores.js";

const SETTING = "backup_ontdooid", DAGEN = 7, DAG = 864e5, KIJK_MS = 60_000;
export interface Dooi { at: number; klaar: boolean }
type Alle = Record<string, Dooi>;
const lees = (svc: ClusterService, nu = Date.now()): Alle => { try { return Object.fromEntries(Object.entries(JSON.parse(svc.getSetting(SETTING) || "{}") as Alle).filter(([, d]) => nu - d.at < (DAGEN + 1) * DAG)); } catch { return {}; } };

const gekeken = new Map<string, number>();
async function open(s: ObjectStore, key: string): Promise<boolean> {
  try { const r = await s.get(key); r?.on("error", () => {}).destroy(); return !!r; } catch (e) { if (e instanceof InArchief) return false; throw e; }
}
/** Bij "<kenmerk>/<naam>": wat er uit het archief gevraagd is, en of het er al is. Hooguit eens per minuut echt kijken. */
export async function ontdooid(svc: ClusterService): Promise<Alle> {
  const alle = lees(svc); let anders = false;
  await Promise.all(Object.entries(alle).map(async ([sleutel, d]) => {
    if (d.klaar || Date.now() - (gekeken.get(sleutel) ?? 0) < KIJK_MS) return;
    gekeken.set(sleutel, Date.now()); const [id, naam] = sleutel.split("/"), s = svc.stores.find((x) => kenmerk(x.config) === id), y = s && (await inhoud(svc, s).catch(() => null))?.stukken.find((x) => x.naam === naam && x.laag === "archief");
    if (s && y && await open(s, y.key).catch(() => false)) { d.klaar = true; anders = true; }
  }));
  if (anders && svc.raft.isLeader()) svc.setSettingRaw(SETTING, JSON.stringify(alle));
  return alle;
}
/** Vraagt de aanbieder om hem eruit te halen. false = hij staat daar niet in het archief. */
export async function ontdooi(svc: ClusterService, id: string, naam: string): Promise<boolean> {
  const s = svc.stores.find((x) => kenmerk(x.config) === id), y = s && (await inhoud(svc, s)).stukken.find((x) => x.naam === naam && x.laag === "archief");
  if (!s?.uitArchief || !y) return false;
  await s.uitArchief(y.key, DAGEN); gekeken.delete(`${id}/${naam}`);
  svc.setSettingRaw(SETTING, JSON.stringify({ ...lees(svc), [`${id}/${naam}`]: { at: Date.now(), klaar: false } })); return true;
}

/** Voor de tijdmachine: kwam er niets of iets van eerder terug, terwijl er in het archief een back-up van dichter bij dat moment staat? */
export async function betereInArchief(svc: ClusterService, at: number, kreeg: string | null): Promise<boolean> {
  const alle = (await Promise.all(svc.stores.map((s) => inhoud(svc, s).then((i) => i.stukken, () => [])))).flat().filter((y) => y.ts <= at), seq = kreeg ? Number(kreeg.slice(kreeg.lastIndexOf("/") + 1).split("-")[0]) : -1;
  const beste = alle.sort((a, b) => b.seq - a.seq)[0];
  return !!beste && beste.seq > seq && alle.filter((y) => y.naam === beste.naam).every((y) => y.laag === "archief");
}
