/**
 * De bedrijven waar deze cloud draait, voor de lijst met leveranciers. Wat we over hun keurmerken weten komt uit web/shared/soevereiniteit.js, met bron en
 * datum; hier staat geen eigen lijst.
 */
import { clusterService } from "../cluster/routes.js";
import { plekkenVan } from "../zekerheid/routes.js";
import { getAdapter } from "../cluster/adapters.js";
import type { Weetje } from "./registers.js";

export interface Leverancier { id: string; naam: string; doet: string; land: string; contract: string; belang: string; europa: boolean | null; weetjes: Weetje[] }
interface Keur { keur: string; tekst: string; datum: string; bron: string; zelf?: boolean; via?: string }
interface Feiten { AANBIEDERS: Record<string, { naam: string; bedrijf: { naam: string; land: string }; keuren?: Keur[] }>; inEuropa: (land: string) => boolean; landNaam: (land: string) => string }
let feiten: Feiten | null = null;
/** Hetzelfde bestand als de schermen gebruiken; het draait ook hier. */
export const laadFeiten = async () => { feiten ??= await import(new URL("../../web/shared/soevereiniteit.js", import.meta.url).href) as Feiten; };

/** Een keurmerk dat over beveiliging gaat; hoe Europees een bedrijf is, staat bij Soevereiniteit. */
const OVER_BEVEILIGING = /^(?:ISO|C5|SOC|NEN|SecNumCloud|HDS|TISAX)/;
const DOET: Record<string, string> = { server: "Servers", opslag: "Opslag en back-ups", dns: "Het adres van je cloud (DNS)" };

export function leveranciersNu(): Leverancier[] {
  const svc = clusterService(); if (!svc?.db || !feiten) return [];
  const bij = new Map<string, Set<string>>(), zet = (id: string | null | undefined, wat: string) => { if (id && !getAdapter(id)?.testOnly) (bij.get(id) ?? bij.set(id, new Set()).get(id)!).add(wat); };
  for (const p of plekkenVan(svc)) zet(p.cloud, p.soort === "kopie" ? "opslag" : "server");
  for (const d of svc.cfg.dns) zet(d.type === "file" ? null : d.type, "dns");
  return [...bij].map(([id, doet]) => {
    const a = feiten!.AANBIEDERS[id], land = a?.bedrijf.land ?? getAdapter(id)?.home ?? "";
    const keuren = (a?.keuren ?? []).filter((k) => OVER_BEVEILIGING.test(k.keur));
    return {
      id: `plek-${id}`, naam: a?.bedrijf.naam ?? getAdapter(id)?.name ?? id, doet: Object.keys(DOET).filter((k) => doet.has(k)).map((k) => DOET[k]).join(", "), land: land ? feiten!.landNaam(land) : "",
      // Een adres (DNS) vertelt niets over mensen; bij servers en opslag staan je gegevens wel.
      contract: doet.has("server") || doet.has("opslag") ? "zoek" : "nvt", belang: doet.has("server") ? "3" : "2", europa: land ? feiten!.inEuropa(land) : null,
      weetjes: keuren.map((k) => ({ tekst: `${k.keur}: ${k.tekst}`, bron: k.bron })),
    };
  });
}
