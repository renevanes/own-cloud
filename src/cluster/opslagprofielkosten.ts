/**
 * Wat de opslag van deze cloud per maand meer of minder kost met een ander profiel, gerekend met de bestanden die er nu staan. Volgt dezelfde regels als
 * het verplaatsen zelf (lagen.ts). Wat al in een back-up staat blijft daar zoals het is, en een opslag met één soort kost altijd hetzelfde.
 */
import { opties } from "../opslag/opties.js";
import { rekenVan } from "./klassekosten.js";
import { KLASSE_MAX, KLASSE_MIN, doetMee, klasse, laagVan, plekVan, rijp, type Gebruik, type Laag, type Lijsten, type Tempo, type TempoVan } from "./lagen.js";
import { OPSLAGPROFIELEN, tempoVanTrede } from "./opslagprofiel.js";
import type { ClusterService } from "./service.js";

const EVEN = 5000;
/** Per trede het verschil met nu, in euro per maand zonder btw. Null: een prijs is onbekend. */
export async function scheeltPerProfiel(svc: ClusterService, l: Lijsten, tempoBij: (p: Tempo | null) => TempoVan, gebruik: Map<string, Gebruik>, nu: number): Promise<Record<number, number | null>> {
  const reken = rekenVan(svc), slim = opties((k) => svc.getSetting(k)).slim, alle = svc.stores.map((s) => s.config), uit: Record<number, number | null> = {};
  for (const { trede } of OPSLAGPROFIELEN) {
    const tempo = tempoBij(tempoVanTrede(trede, false)); let som: number | null = 0, n = 0;
    for (const s of alle) {
      const zuinig = klasse(s, "zuinig"), prijs = svc.gewonePrijs(s.name);
      if (s.purpose !== "replica" || s.eigen || !zuinig || (zuinig.gebouw && !alle.some((x) => plekVan(x) !== plekVan(s)))) continue;
      for (const [rel, o] of l.get(s.name) ?? []) {
        if (++n % EVEN === 0) await new Promise((r) => setImmediate(r));
        if (som === null) break;
        if (!doetMee(rel) || o.size < KLASSE_MIN || o.size > KLASSE_MAX) continue;
        const nuLaag = laagVan(o.klasse), t = tempo(rel); if (nuLaag === "archief" || t === undefined || t?.diep) continue;
        const straks: Laag = !t ? "gewoon" : nuLaag === "zuinig" || (reken.loont(s, o.size, t) && rijp(t, o.size, gebruik.get(rel), o.at ?? nu, nu, slim)) ? "zuinig" : "gewoon";
        if (straks === nuLaag) continue;
        const per = prijs === null ? null : reken.scheelt(s, "zuinig", o.size, t);
        som = per === null ? null : som + (o.size / 1e9) * (straks === "zuinig" ? -per : per);
      }
    }
    uit[trede] = som === null ? null : Math.round(som * 100) / 100;
  }
  return uit;
}
