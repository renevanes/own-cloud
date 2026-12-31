/**
 * Mag je cloud dit voorstel om te groeien (groeivoorstel.ts) zelf uitvoeren? Alleen als de eigenaar dat koos, binnen de grens die hij bevestigde, en
 * hooguit één keer per 30 dagen, tenzij de schijf binnen 14 dagen vol is. In alle andere gevallen blijft het een vraag, met de reden erbij.
 */
import { adresVanzelf } from "./adreshand.js";
import { leesKeuzes, magServers } from "./aanbiederkeuze.js";
import { beheerd } from "./clouds.js";
import { nietBestellen, leesGroei } from "./groeikeuze.js";
import type { Voorstel } from "./groeivoorstel.js";
import { huurt } from "./huurt.js";
import { HAND_ZELF, ZELF_GESTOPT, profielOp, werk } from "./profiel.js";
import { waaromMaat } from "./servermaat.js";
import type { ClusterService } from "./service.js";

const DAG = 864e5;
/** Zo lang na een verandering blijft het rustig, en zo snel vol gaat daarvoor. */
export const RUST = 30, HAAST = 14;
/** Zoveel formaten probeert je cloud zelf. Lukt het dan nog niet, dan is het aan de eigenaar. */
const POGINGEN = 2;

export const TEGEN = "Je hield dit eerder tegen. Daarom beslis jij.";
/** De rekening van de servers gaat naar een aanbieder: dan is er geen eigen grens om binnen te blijven. */
export const anderBetaalt = (svc: Pick<ClusterService, "cfg" | "getSetting">) => beheerd(svc as ClusterService) || huurt(svc.getSetting("dienst_report"));

/** De laatste keer dat je cloud zelf een server groter wilde maken en dat niet doorging, voor zover dat nog telt. */
function mislukt(svc: ClusterService, nu: number) {
  const w = werk(svc);
  return w?.groter && w.vanzelf && (w.fase === "mislukt" || w.fase === "gestopt") && nu - w.sinds < RUST * DAG && w.sinds > leesGroei(svc).sinds ? w : null;
}
/** Formaten die de aanbieder niet kon leveren: de volgende keer neemt je cloud een andere. */
export function nietTeKrijgen(svc: ClusterService, nu: number): string[] {
  const w = mislukt(svc, nu); return w?.nietGemaakt ? [...(w.niet ?? []), ...w.servers.filter((s) => !s.nodeId).map((s) => s.size)] : [];
}

/** `stil`: er is niets te vragen, je cloud wacht alleen even. */
export interface Waarom { reden: string; stil?: true }
/** Waarom je cloud dit voorstel niet zelf uitvoert, of null als het mag. */
export function waaromVragen(svc: ClusterService, v: Pick<Voorstel, "server" | "dagen" | "keus" | "uitgave" | "tegen">, nu: number): Waarom | null {
  const n = svc.nodes("status = 'ready'").find((x) => x.id === v.server), w = werk(svc), mis = mislukt(svc, nu);
  if (!v.keus || !n) return { reden: "" };
  if (anderBetaalt(svc)) return { reden: "Je aanbieder betaalt je servers. Daarom beslis jij." };
  if (!adresVanzelf(svc)) return { reden: HAND_ZELF };
  if (!magServers(leesKeuzes(svc), n.provider)) return { reden: "Je wilt geen servers meer bij deze aanbieder. Daarom beslis jij." };
  const geld = nietBestellen(svc, v.uitgave ?? { straks: null }); if (geld) return { reden: geld };
  if (v.tegen) return { reden: TEGEN };
  if (mis?.fase === "gestopt" && mis.fout === ZELF_GESTOPT) return { reden: "Je stopte dit de vorige keer zelf. Daarom beslis jij." };
  if (mis?.fase === "mislukt" && (!mis.nietGemaakt || nietTeKrijgen(svc, nu).length >= POGINGEN)) return { reden: "De vorige keer lukte het niet. Daarom beslis jij." };
  // Dan komt er al een server die groot genoeg is. Lukt dat niet, dan wacht dit hooguit een dag langer.
  const op = profielOp(svc); if (op && nu < op + DAG) return { reden: "Je cloud past zich binnenkort al aan je profiel aan. Daarna kijkt hij opnieuw.", stil: true };
  if (w?.fase === "klaar" && nu - w.sinds < RUST * DAG && v.dagen >= HAAST) return { reden: "Je servers zijn net veranderd. Je cloud wacht daarom nog even, tenzij het haast krijgt.", stil: true };
  return waaromMaat(svc, v.server, v.keus);
}
