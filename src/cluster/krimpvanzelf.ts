/**
 * Mag je cloud een server zelf kleiner maken? Alleen als de eigenaar dat koos, binnen de grens die hij bevestigde, en hooguit één keer per 30 dagen.
 * In alle andere gevallen blijft het een vraag, met de reden erbij.
 */
import { adresVanzelf } from "./adreshand.js";
import { leesKeuzes, magServers } from "./aanbiederkeuze.js";
import { beheerd } from "./clouds.js";
import { leesKrimp, nietKrimpen } from "./groeikeuze.js";
import { huurt } from "./huurt.js";
import type { Maatkeuze } from "./vergroten.js";
import type { Uitgave } from "../kostengrens.js";
import { HAND_ZELF, ZELF_GESTOPT, profielOp, werk } from "./profiel.js";
import { waaromMaat } from "./servermaat.js";
import type { ClusterService } from "./service.js";

const DAG = 864e5;
/** Zo lang moet er ruimte zijn, en zo lang na een verandering blijft het rustig. */
export const RUIM = 60, RUST = 30;
/** Zoveel euro per maand moet kleiner minstens schelen. */
export const SCHEELT = 3;

export const TEGEN = "Je hield dit eerder tegen. Daarom beslis jij.";

function mislukt(svc: ClusterService, nu: number) {
  const w = werk(svc);
  return w?.kleiner && w.vanzelf && (w.fase === "mislukt" || w.fase === "gestopt") && nu - w.sinds < RUST * DAG && w.sinds > leesKrimp(svc).sinds ? w : null;
}

export interface Waarom { reden: string; stil?: true }
const anderBetaalt = (svc: ClusterService) => beheerd(svc) || huurt(svc.getSetting("dienst_report"));
export function waaromKrimp(svc: ClusterService, v: { server: string; keus: Maatkeuze | null; uitgave?: Uitgave; tegen?: true }, nu: number): Waarom | null {
  const n = svc.nodes("status = 'ready'").find((x) => x.id === v.server), w = werk(svc), mis = mislukt(svc, nu);
  if (!v.keus || !n) return { reden: "" };
  if (anderBetaalt(svc)) return { reden: "Je aanbieder betaalt je servers. Daarom beslis jij." };
  if (!adresVanzelf(svc)) return { reden: HAND_ZELF };
  if (!magServers(leesKeuzes(svc), n.provider)) return { reden: "Je wilt geen servers meer bij deze aanbieder. Daarom beslis jij." };
  const geld = nietKrimpen(svc, v.uitgave ?? { straks: null }); if (geld) return { reden: geld };
  if (v.tegen) return { reden: TEGEN };
  if (mis?.fase === "gestopt" && mis.fout === ZELF_GESTOPT) return { reden: "Je stopte dit de vorige keer zelf. Daarom beslis jij." };
  if (mis?.fase === "mislukt") return { reden: "De vorige keer lukte het niet. Daarom beslis jij." };
  const op = profielOp(svc); if (op && nu < op + DAG) return { reden: "Je cloud past zich binnenkort al aan je profiel aan. Daarna kijkt hij opnieuw.", stil: true };
  if (w?.fase === "klaar" && nu - w.sinds < RUST * DAG) return { reden: "Je servers zijn net veranderd. Je cloud wacht daarom nog even.", stil: true };
  // Wat groter werd omdat het vol raakte, maakt je cloud niet uit zichzelf weer kleiner.
  const gegroeid = (() => { try { return (JSON.parse(svc.getSetting("plaats_gegroeid") || "null") as { schijf?: number } | null)?.schijf ?? 0; } catch { return 0; } })();
  if (gegroeid && (v.keus.schijf ?? 0) < gegroeid * 0.88) return { reden: "Je server werd groter omdat hij vol raakte. Daarom beslis jij." };
  return waaromMaat(svc, v.server, v.keus);
}
