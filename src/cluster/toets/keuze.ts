/**
 * Welk profiel de eisen bepaalt. Regelt de eigenaar zijn cloud zelf, dan is dat het profiel uit Profiel. Regelt een aanbieder de cloud (de
 * Dienst), dan kiest de klant hier een profiel alleen voor de eisen (instelling plaats_eisen): er verhuist niets door, maar hij ziet of
 * waar zijn cloud nu draait daaraan voldoet.
 */
import { profielId } from "../afweging.js";
import type { ClusterService } from "../service.js";
import { keusVan, type Keus } from "./eisen.js";
import { leesJson } from "./score.js";

export const EISEN_INST = "plaats_eisen";
export const beheerd = (svc: ClusterService) => Object.values(svc.cfg.providers).some((p) => p.api);
export const keuze = (svc: ClusterService): Keus | null => { const k = beheerd(svc) ? leesJson<Keus>(svc, EISEN_INST) : keusVan(svc); return k && { ...k, profiel: profielId(k.profiel) }; };
