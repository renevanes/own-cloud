/**
 * De schijf van elke server met je gegevens, gevraagd door de leider. Elke server heeft een eigen schijf, en de kleinste bepaalt of er nog iets bij past.
 * Een server die niet antwoordt of een oudere versie heeft komt er wel bij te staan, maar zonder wat we van hem niet weten.
 */
import { schijfstand, type Schijfstand } from "../opslag/stand.js";
import { schijfmeter, type Ruimte } from "../schijfruimte.js";
import { plekNaam } from "../zekerheid/opslagplek.js";
import { place } from "./places.js";
import type { ClusterService, NodeRow } from "./service.js";
import { rpc } from "./transport.js";
import { FEATURES, fetchNodeInfo } from "./updates.js";

const KENT = "schijfstand-v1";
FEATURES.push(KENT);

export interface ServerRuimte { id: string; naam: string; hier: boolean; /** null: hij antwoordt niet, of zegt het niet. */ ruimte: Ruimte | null }
export interface ServerStand extends ServerRuimte { /** null: een oudere versie, of geen antwoord. */ stand: Schijfstand | null; stil: boolean }
export interface OpslagPlek { id: string; naam: string; /** null: nog niet geteld. */ bytes: number | null }

const servers = (svc: ClusterService) => svc.nodes("kind = 'data' AND status IN ('syncing','ready')");
const vanServer = (svc: ClusterService, n: NodeRow) => ({ id: n.id, naam: place(n), hier: n.id === svc.self.id });

/** Hoeveel er nu op elke server vrij is; altijd vers gevraagd. */
export const ruimtes = (svc: ClusterService): Promise<ServerRuimte[]> => Promise.all(servers(svc).map(async (n) => ({
  ...vanServer(svc, n), ruimte: n.id === svc.self.id ? schijfmeter.ruimte(svc.dataDir) : (await fetchNodeInfo(svc, n).catch(() => null))?.ruimte ?? null,
})));

export const standen = (svc: ClusterService, vers: boolean): Promise<ServerStand[]> => Promise.all(servers(svc).map(async (n) => {
  const basis = vanServer(svc, n);
  if (basis.hier) { const stand = schijfstand(vers); return { ...basis, ruimte: stand.ruimte, stand, stil: false }; }
  const info = await fetchNodeInfo(svc, n).catch(() => null);
  const stand = info?.features?.includes(KENT) ? await rpc<Schijfstand>(svc.keys.cluster, n.cluster_url!, { type: "schijfstand", vers }, 5000, n).catch(() => null) : null;
  return { ...basis, ruimte: stand?.ruimte ?? info?.ruimte ?? null, stand, stil: !info };
}));

/** Wat er in je opslag staat, zoals bij de laatste ronde langs alle bestanden geteld (verdelen.ts). Zonder back-ups van de database. */
export function opslagplekken(svc: ClusterService): OpslagPlek[] {
  const noem = plekNaam(svc), geteld = new Map(svc.verdeling?.opslag.map((o) => [o.naam, Object.values(o.bytes).reduce((n, b) => n + b, 0)]));
  return svc.cfg.stores.map((s) => ({ id: s.name, naam: noem(s.name).naam, bytes: geteld.get(s.name) ?? null }));
}
