/**
 * De bedrijven waar deze cloud draait, voor de lijst met leveranciers. Wat we over hun keurmerken weten komt uit web/shared/soevereiniteit.js, met bron en
 * datum; hier staat geen eigen lijst.
 */
import { alleKoppelingen } from "../koppelingen/index.js";
import { dienst } from "../koppelingen/basis.js";
import { clusterService } from "../cluster/routes.js";
import { FEITEN } from "../cluster/toets/feiten.js";
import { VOORVALLEN } from "../cluster/toets/voorvallen.js";
import { plekkenVan } from "../zekerheid/routes.js";
import { getAdapter } from "../cluster/adapters.js";
import { JAAR } from "./basis.js";
import type { Weetje } from "./registers.js";

export interface Leverancier { id: string; naam: string; doet: string; land: string; contract: string; belang: string; europa: boolean | null; weetjes: Weetje[] }
interface Keur { keur: string; tekst: string; datum: string; bron: string; zelf?: boolean; via?: string }
interface Feiten { AANBIEDERS: Record<string, { naam: string; bedrijf: { naam: string; land: string }; keuren?: Keur[] }>; inEuropa: (land: string) => boolean; landNaam: (land: string) => string }
let feiten: Feiten | null = null;
/** Hetzelfde bestand als de schermen gebruiken; het draait ook hier. */
export const laadFeiten = async () => { feiten ??= await import(new URL("../../web/shared/soevereiniteit.js", import.meta.url).href) as Feiten; };

/** Een keurmerk dat over beveiliging gaat; hoe Europees een bedrijf is, staat bij Beoordeling. */
const OVER_BEVEILIGING = /^(?:ISO|C5|SOC|NEN|SecNumCloud|HDS|TISAX)/;
const DOET: Record<string, string> = { server: "Servers", opslag: "Opslag en back-ups", dns: "Het adres van je cloud (DNS)" };

/** Wat we van zijn overeenkomst weten, en wat er het afgelopen jaar misging. Met bron: iemand leest het na voordat het telt. */
function weetjesVan(id: string, nu: number): Weetje[] {
  const v = FEITEN[id]?.verwerker, sinds = new Date(nu - JAAR).toISOString().slice(0, 10), mis = VOORVALLEN.filter((x) => x.aanbieder === id && x.ernst > 0 && x.datum >= sinds);
  return [...(v ? [{ tekst: `Verwerkersovereenkomst: ${v.tekst}`, bron: v.bron }] : []), ...mis.map((x) => ({ tekst: `${x.soort === "lek" ? "Datalek" : "Storing"} op ${x.datum}: ${x.tekst}`, bron: x.bron }))];
}
/** Diensten die iemand koppelde. Waar het bedrijf zit en of er een contract is, weten we niet zeker: dat zoekt de eigenaar uit. */
function gekoppeld(): Leverancier[] {
  const per = new Map<string, Leverancier>();
  for (const k of alleKoppelingen()) {
    const d = k.dienst ? dienst(k.dienst) : undefined; if (!d || per.has(d.id)) continue;
    per.set(d.id, { id: `koppel-${d.id}`, naam: d.naam, doet: DOET_KOPPELING[d.soort], land: "", contract: "zoek", belang: "1", europa: null, weetjes: [{ tekst: "Iemand koppelde deze dienst aan je cloud. Daar gaan dan gegevens heen of vandaan." }, ...(d.weetjes ?? [])] });
  }
  return [...per.values()];
}
const DOET_KOPPELING: Record<string, string> = { boekhouden: "Boekhouding", betalen: "Betalingen", videobellen: "Videobellen", bestanden: "Opslag van bestanden", agenda: "Agenda en contacten", ai: "AI die meeschrijft" };

export function leveranciersNu(nu = Date.now()): Leverancier[] {
  const svc = clusterService(), los = gekoppeld(); if (!svc?.db || !feiten) return los;
  const bij = new Map<string, Set<string>>(), zet = (id: string | null | undefined, wat: string) => { if (id && !getAdapter(id)?.testOnly) (bij.get(id) ?? bij.set(id, new Set()).get(id)!).add(wat); };
  for (const p of plekkenVan(svc)) zet(p.cloud, p.soort === "kopie" ? "opslag" : "server");
  for (const d of svc.cfg.dns) zet(d.type === "file" ? null : d.type, "dns");
  return [...[...bij].map(([id, doet]): Leverancier => {
    const a = feiten!.AANBIEDERS[id], land = a?.bedrijf.land ?? getAdapter(id)?.home ?? "";
    const keuren = (a?.keuren ?? []).filter((k) => OVER_BEVEILIGING.test(k.keur));
    return {
      id: `plek-${id}`, naam: a?.bedrijf.naam ?? getAdapter(id)?.name ?? id, doet: Object.keys(DOET).filter((k) => doet.has(k)).map((k) => DOET[k]).join(", "), land: land ? feiten!.landNaam(land) : "",
      // Een adres (DNS) vertelt niets over mensen; bij servers en opslag staan je gegevens wel.
      contract: doet.has("server") || doet.has("opslag") ? "zoek" : "nvt", belang: doet.has("server") ? "3" : "2", europa: land ? feiten!.inEuropa(land) : null,
      weetjes: [...keuren.map((k) => ({ tekst: `${k.keur}: ${k.tekst}`, bron: k.bron })), ...weetjesVan(id, nu)],
    };
  }), ...los];
}
