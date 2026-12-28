/**
 * Het zware deel van de back-uptest op een reserve in plaats van op de server die iedereen gebruikt.
 *
 * Een hele database terughalen en tienduizenden bestanden nakijken vraagt veel van de schijf en van het geheugen. Op een kleine server kan de
 * cloud daar tellen lang van stilstaan. Een reserve heeft het rustig, en heeft dezelfde sleutels en opslagplaatsen.
 *
 * De leider houdt de opdracht, het ritme en de uitslag. Elke paar tellen vraagt hij de reserve hoe het ervoor staat; de eerste keer begint die
 * eraan. Vraagt niemand er meer naar, dan stopt de reserve. Wat is nagekeken blijft daar staan (backuptesttussenstand.ts), dus na een herstart
 * van de reserve of een wissel van leider gaat hij verder. Is er geen reserve die het kan, dan doet de leider het zelf (backuptest.ts).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adem, geremd, onverwachtGestopt, pauze, volg } from "../druk.js";
import { rustigWeg } from "../schijfbeurten.js";
import { houdVrij, schijfmeter } from "../schijfruimte.js";
import { testApart, type Gelezen, type Voortgang } from "./backuptestdraad.js";
import { ruimTussenstand, tussenstandVan } from "./backuptesttussenstand.js";
import { lastSeq } from "./changelog.js";
import type { ClusterService, NodeRow } from "./service.js";
import { rpc } from "./transport.js";
import { FEATURES, localNodeInfo, nodeInfos } from "./updates.js";

export const FUNCTIE = "backuptest-reserve-v1";
FEATURES.push(FUNCTIE);

const SEC = 1000, MIN = 60 * SEC;
/** Te vervangen in tests. */
export const maat = {
  /** Zo vaak vraagt de leider hoe het gaat. */
  vraag: 2 * SEC,
  /** Vraagt de leider zolang niets meer, dan stopt de reserve. */
  stil: 2 * MIN,
  /** Antwoordt de reserve zolang niet, dan begint de leider opnieuw: daar, of bij zichzelf. Een herstart voor een nieuwe versie duurt korter. */
  weg: 5 * MIN,
  /** Begint de reserve zo vaak opnieuw aan dezelfde opslag, dan valt hij er waarschijnlijk van om. */
  keer: 3,
  /** Zoveel wijzigingen mag de reserve achterlopen. */
  achter: 1000,
};

/** `stop`: de leider wil de uitslag niet meer, bijvoorbeeld omdat er een update begint. */
export interface Vraag { opdracht: string; store: string; verwacht: number; stop?: boolean }
/** `sinds`: wanneer deze poging op de reserve begon. */
export type Antwoord = { kanNiet: string } | { sinds: number; ver: Voortgang | null } | { klaar: Gelezen } | { fout: string };

// ───────── Op de reserve ─────────

interface Hier { vraag: Vraag; sinds: number; gevraagd: number; ver: Voortgang | null; uit?: Antwoord; af: Promise<void> }
const hier = new WeakMap<ClusterService, Hier>();
class Gestopt extends Error {}

/** Past de database er twee keer bij? Zoveel is er hooguit nodig: het bestand zelf en de wijzigingen die er nog in moeten. */
function past(svc: ClusterService) {
  const r = schijfmeter.ruimte(os.tmpdir()), groot = ["", "-wal"].reduce((n, x) => n + (fs.statSync(svc.db!.name + x, { throwIfNoEntry: false })?.size ?? 0), 0);
  return !r || r.vrij > 2 * groot + houdVrij(r.totaal);
}

/** Het antwoord op de vraag van de leider. Dezelfde vraag nog een keer is dezelfde test. */
export function testHier(svc: ClusterService, vraag: Vraag): Antwoord {
  const al = hier.get(svc), zelfde = al?.vraag.opdracht === vraag.opdracht && al.vraag.store === vraag.store;
  if (vraag.stop) { if (al && !al.uit) al.gevraagd = 0; return { kanNiet: "gestopt" }; }
  if (al && zelfde) { al.gevraagd = Date.now(); return al.uit ?? { sinds: al.sinds, ver: al.ver }; }
  if (al && !al.uit) { al.gevraagd = 0; return { sinds: al.sinds, ver: null }; } // eerst stopt de test die er nog liep
  const st = svc.stores.find((s) => s.name === vraag.store);
  if (!st || !svc.db || !/^[\w-]{1,80}$/.test(vraag.opdracht)) return { kanNiet: "deze server kent de opslag niet" };
  if (svc.raft.leaderId === svc.self.id) return { kanNiet: "deze server leidt nu zelf" };
  if (!past(svc)) return { kanNiet: "te weinig ruimte op de schijf" };
  const nu: Hier = { vraag, sinds: Date.now(), gevraagd: Date.now(), ver: null, af: Promise.resolve() };
  hier.set(svc, nu);
  ruimTussenstand(svc.dataDir, vraag.opdracht);
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "drill-")), stop = () => Date.now() - nu.gevraagd > maat.stil || svc.raft.leaderId === svc.self.id;
  let even: Promise<void> | null = null;
  const tussendoor = async () => { await (even ??= adem(stop).finally(() => { even = null; })); if (stop()) throw new Gestopt(); };
  const opdracht = { store: st.config, db: svc.keys.db!, blobs: svc.keys.blobs!, map, verwacht: vraag.verwacht, tussenstand: tussenstandVan(svc.dataDir, vraag.opdracht, st.config) };
  // Pas klaar als er is opgeruimd: de volgende opslag heeft die ruimte nodig.
  nu.af = volg("backuptest", () => testApart(opdracht, tussendoor, (v) => { nu.ver = v; }).finally(() => rustigWeg(map)))
    .then((klaar) => { nu.uit = { klaar }; }, (e: Error & { code?: string }) => {
      if (e instanceof Gestopt) hier.delete(svc); // vraagt er weer iemand, dan gaat hij verder
      else nu.uit = /ENOSPC|SQLITE_FULL|te weinig ruimte/.test(`${e.code} ${e.message}`) ? { kanNiet: "te weinig ruimte op de schijf" } : { fout: e.message };
    });
  return { sinds: nu.sinds, ver: null };
}
/** Deze server leidt nu zelf en wil aan een test beginnen: eerst moet klaar zijn wat hier nog voor de vorige leider liep. */
export async function stopHier(svc: ClusterService) { const al = hier.get(svc); if (al && !al.uit) { al.gevraagd = 0; await al.af; } }

// ───────── Op de leider ─────────

/** De reserve die het kan: hij is bij, draait dezelfde versie en antwoordt. Zijn er meer, dan die met de meeste ruimte. */
export function kiesReserve(svc: ClusterService): NodeRow | null {
  if (!svc.raft.peers?.size) return null; // één server
  const infos = nodeInfos(svc), versie = localNodeInfo().version, stand = lastSeq(svc.db!);
  return svc.nodes("kind = 'data' AND status = 'ready'").filter((n) => {
    const info = infos[n.id], peer = svc.raft.peers.get(n.id);
    return n.id !== svc.self.id && !!n.cluster_url && !!peer && Date.now() - peer.lastContact < 10 * SEC && stand - peer.ackSeq <= maat.achter && info?.version === versie && !!info.features?.includes(FUNCTIE);
  }).sort((a, b) => (infos[b.id].ruimte?.vrij ?? 0) - (infos[a.id].ruimte?.vrij ?? 0))[0] ?? null;
}

/** De reserve kan het niet: dan doet de leider het zelf. */
export class KanNiet extends Error {}
/** De reserve is weg, of blijft er steeds opnieuw aan beginnen. */
export class ReserveWeg extends Error {}

/**
 * Laat de reserve één opslag testen en wacht op de uitslag; `stop` gooit een fout als de leiding weg is. Dezelfde uitkomst als `testApart`.
 */
export async function testDaar(svc: ClusterService, n: Pick<NodeRow, "cluster_url">, vraag: Vraag, stop: () => void, ver?: (v: Voortgang) => void,
  stuur = (v: Vraag) => rpc<Antwoord>(svc.keys.cluster, n.cluster_url!, { type: "backuptest", ...v }, 10 * SEC)): Promise<Gelezen> {
  let gehoord = Date.now(), sinds = 0, keer = 0;
  for (;;) {
    try { stop(); } catch (e) { void stuur({ ...vraag, stop: true }).catch(() => { /* dan stopt hij omdat niemand meer iets vraagt */ }); throw e; }
    const a = await stuur(vraag).catch(() => null);
    if (a) gehoord = Date.now();
    else if (Date.now() - gehoord > maat.weg) { onverwachtGestopt(["backuptest"]); throw new ReserveWeg("de reserve antwoordt niet meer"); }
    if (a && "kanNiet" in a) throw new KanNiet(a.kanNiet);
    if (a && "klaar" in a) return a.klaar;
    if (a && "fout" in a) throw new Error(a.fout);
    if (a && a.sinds !== sinds) { sinds = a.sinds; if (++keer > maat.keer) { onverwachtGestopt(["backuptest"]); throw new ReserveWeg("de reserve begint er steeds opnieuw aan"); } }
    if (a?.ver) ver?.(a.ver);
    await new Promise((r) => setTimeout(r, maat.vraag));
  }
}
/** Zoals `zwaar`, maar zonder een plek bezet te houden: het werk is ergens anders. Stilgezet of geremd is ook hier stilgezet of geremd. */
export const elders = <T>(fn: () => Promise<T>): Promise<T | undefined> => (stilgezet() || geremd("backuptest") ? Promise.resolve(undefined) : volg("backuptest", fn));
/** Zet de eigenaar de test stil terwijl hij loopt, dan hoeft de reserve ook niet door. */
export const stilgezet = () => !!pauze("backuptest");
