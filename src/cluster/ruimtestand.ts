/**
 * Per server wat er van zijn schijf af is, wat er terugkwam omdat iemand het opende, en hoeveel er nu nog af kan. Elke server weet dat alleen van
 * zichzelf; de leider vraagt het. Een server die niet antwoordt of een oudere versie heeft staat er wel bij, zonder wat we van hem niet weten.
 */
import { doetServerMee, opdrachtVoor, ZELF_FEATURE, type Hoeveel } from "../opslag/vanzelf.js";
import { schijfmeter } from "../schijfruimte.js";
import { place } from "./places.js";
import type { ClusterService } from "./service.js";
import { rpc } from "./transport.js";
import { FEATURES, fetchNodeInfo } from "./updates.js";
import { kanVrij } from "./verdelen.js";

FEATURES.push(ZELF_FEATURE);

interface Deel { aantal: number; /** null: nog niet geteld. */ bytes: number | null }
export interface Ruimtestand { eraf: Deel; terug: Deel; /** Bezig met een eenmalige opdracht. */ bezig: boolean; kan?: Record<Hoeveel, number>; totaal?: number | null }
export interface ServerRuimtestand { id: string; naam: string; hier: boolean; mee: boolean; /** null: geen antwoord, of een oudere versie. */ stand: Ruimtestand | null }

const telt = new WeakMap<ClusterService, Promise<Record<Hoeveel, number>>>();
/** Uitrekenen gaat langs alle bestanden: vraagt iemand het nog eens, dan wacht die op dezelfde uitkomst. */
function reken(svc: ClusterService) {
  let p = telt.get(svc);
  if (!p) telt.set(svc, (p = kanVrij(svc).finally(() => telt.delete(svc))));
  return p;
}
/** Van deze server zelf. `reken`: ook uitrekenen hoeveel er nu af kan. */
export async function ruimteHier(svc: ClusterService, ook: boolean): Promise<Ruimtestand> {
  const aantal = svc.elders.lijst.length, o = opdrachtVoor(svc, svc.self.id);
  return {
    eraf: { aantal, bytes: aantal ? svc.verdeling?.server.bytes ?? null : 0 }, terug: svc.terug.som(), bezig: !!o && doetServerMee(svc, svc.self.id) && svc.opdrachtKlaar !== o.at,
    ...(ook ? { kan: await reken(svc), totaal: schijfmeter.ruimte(svc.dataDir)?.totaal ?? null } : {}),
  };
}
export const ruimteOveral = (svc: ClusterService, ook: boolean): Promise<ServerRuimtestand[]> => Promise.all(svc.nodes("kind = 'data' AND status IN ('syncing','ready')").map(async (n) => {
  const hier = n.id === svc.self.id, basis = { id: n.id, naam: place(n), hier, mee: doetServerMee(svc, n.id) };
  if (hier) return { ...basis, stand: await ruimteHier(svc, ook).catch(() => null) };
  const kent = (await fetchNodeInfo(svc, n).catch(() => null))?.features?.includes(ZELF_FEATURE);
  return { ...basis, stand: kent ? await rpc<Ruimtestand>(svc.keys.cluster, n.cluster_url!, { type: "ruimtestand", reken: ook }, ook ? 120_000 : 5000, n).then((s) => (s?.eraf ? s : null), () => null) : null };
}));
