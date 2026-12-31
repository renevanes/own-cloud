/** Wat Opslag en kosten laat zien over servers die bijna vol waren: wat eraf ging, met welke regel, en waar niets meer af kan. */
import { schijfmeter } from "../schijfruimte.js";
import { place } from "./places.js";
import { noodNu, vastgelopen, type Nood } from "./noodstand.js";
import type { ClusterService } from "./service.js";
import { nodeInfos } from "./updates.js";

export interface NoodServer extends Nood { id: string; naam: string; /** Nog te vol, en er kan niets meer af. */ vast: boolean }
export function noodOverzicht(svc: ClusterService): NoodServer[] {
  const infos = nodeInfos(svc);
  return svc.nodes("status IN ('syncing','ready') AND kind = 'data'").flatMap((n) => {
    const hier = n.id === svc.self.id, nood = hier ? noodNu(svc.dataDir) : infos[n.id]?.nood, r = hier ? schijfmeter.ruimte(svc.dataDir) : infos[n.id]?.ruimte;
    return nood ? [{ id: n.id, naam: place(n), ...nood, vast: !!vastgelopen(nood, r?.vrij ?? Infinity) }] : [];
  });
}
