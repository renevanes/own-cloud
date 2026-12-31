/**
 * Wat Kosten nodig heeft om vooruit te kijken: hoeveel dagen er zijn, wat een dag nu kost, de groei van de opslag, en
 * prijzen die een aanbieder al aankondigde. Bedragen zonder btw.
 */
import { groeiKost } from "./opslagkosten.js";
import { opslagStijgt, serverStijgt } from "./aangekondigd.js";
import { dagSom, dagenBewaard, dagenVan } from "./kostendag.js";
import { maat, nodeInfos } from "./updates.js";
import { schijfmeter } from "../schijfruimte.js";
import { vult } from "../opslag/verloop.js";
import type { ClusterService } from "./service.js";

export interface VooruitFeiten { dagen: number; dagNu: number | null; groeiMaand: number | null; stijgt: number }

/** Hoeveel er per dag bij komt, over de servers met je gegevens. Null zolang dat niet bekend is. */
function groeiPerDag(svc: ClusterService): number | null {
  if (!svc.self) return null;
  const info = nodeInfos(svc);
  const groei = svc.nodes("kind = 'data' AND status IN ('syncing','ready')").flatMap((n) => {
    const hier = n.id === svc.self.id, ruimte = hier ? schijfmeter.ruimte(svc.dataDir) : info[n.id]?.ruimte, v = hier ? vult() : info[n.id]?.vult;
    return ruimte && v?.perDag !== undefined ? [v.perDag] : [];
  });
  return groei.length ? Math.max(...groei) : null;
}

export function vooruitFeiten(svc: ClusterService): VooruitFeiten {
  const perDag = groeiPerDag(svc);
  const groeiMaand = perDag === null || !svc.opslagMaten.length ? null : groeiKost(svc.opslagMaten, perDag, 30);
  let stijgt = 0;
  if (svc.db) {
    const info = nodeInfos(svc);
    for (const n of svc.nodes("status IN ('provisioning','syncing','ready')")) {
      if (n.provider === "manual") continue;
      const schijf = n.id === svc.self?.id ? maat().schijf : info[n.id]?.maat?.schijf;
      stijgt += serverStijgt(svc, { kind: n.kind, provider: n.provider, region: n.region, size: n.size, schijf, bedrag: svc.serverKost(n), nodeId: n.id });
    }
    const stand = svc.costs;
    if (stand) stijgt += opslagStijgt(svc, stand.providers.map((p) => ({ id: p.id, storage: p.storage })));
  }
  return { dagen: dagenBewaard(svc.db), dagNu: dagSom(svc.db), groeiMaand, stijgt };
}

export const dagenVoor = (svc: ClusterService, soort: string, id: string) => dagenVan(svc.db, soort, id);
