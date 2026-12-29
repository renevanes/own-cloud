/** Kan deze cloud archiveren, en wat kost elke plek? Alles volgt uit de opslag die er nu is; er is geen vaste indeling. */
import { clusterService } from "../../cluster/routes.js";
import { klasse, terugPrijs, type Laag } from "../../cluster/lagen.js";
import { runtime } from "../../cluster/runtime.js";
import type { ClusterService } from "../../cluster/service.js";
import type { StoreConfig } from "../../cluster/stores.js";
import { FEATURES } from "../../cluster/updates.js";
import { eenKopie } from "../../cluster/verdelen.js";

/** Kent elke server het archief al? */
export const ARCHIEF_FEATURE = "opslag-archief-v1";
FEATURES.push(ARCHIEF_FEATURE);

export interface Kan {
  archief: boolean; diep: boolean;
  /** Is er opslag waar ook bestanden die er al staan goedkoper kunnen worden? In een back-up kan dat niet: die bewaart elke versie. */
  werk: boolean;
  /** Waarom het niet kan, in gewone taal. */
  waarom: string | null;
}
const nee = (waarom: string): Kan => ({ archief: false, diep: false, werk: false, waarom });
export function kanArchief(svc = clusterService()): Kan {
  const stores = svc?.db ? svc.cfg.stores : [];
  if (!svc || !stores.length) return nee("Je cloud bewaart alles op je eigen server. Archiveren kan zodra je er opslag buiten je server bij hebt.");
  if (stores.length < 2 || eenKopie(svc)) return nee("Archiveren kan zodra je cloud twee plekken met back-ups heeft. Zo blijven er van elk bestand altijd twee kopieën.");
  if (runtime.featureMissing(ARCHIEF_FEATURE)) return nee("Je servers worden nog bijgewerkt. Archiveren kan zodra alle dataservers de nieuwste versie draaien.");
  return { archief: true, diep: stores.some((s) => klasse(s, "archief")), werk: stores.some((s) => s.purpose === "replica" && klasse(s, "zuinig")), waarom: null };
}
/** Euro per GB per maand in deze laag, of null als we het niet weten. */
export const prijsVan = (svc: ClusterService, s: StoreConfig, laag: Laag): number | null => (s.eigen ? 0 : laag === "gewoon" ? svc.gewonePrijs(s.name) : klasse(s, laag)?.prijs ?? null);
/** Wat terughalen uit het diepe archief hooguit kost, per GB. */
export function terugKost(svc: ClusterService): number | null {
  const p = svc.cfg.stores.filter((s) => klasse(s, "archief")).map(terugPrijs);
  return p.length && p.every((x) => x !== null) ? Math.max(...(p as number[])) : null;
}
