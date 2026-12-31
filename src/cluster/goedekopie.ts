/**
 * Mag een bestand van de schijf van deze server? Alleen als het op twee verschillende plekken buiten de server staat, en de inhoud daar klopt.
 * Dat er een bestand met de goede naam en grootte staat, zegt niet dat het heel is. Meestal is dat al bewezen door de dagelijkse controle
 * (vakken.ts); zo niet, dan halen we het hier op en vergelijken het. Bij twijfel is het antwoord nee: dan blijft het bestand staan.
 */
import { perPlek } from "./backupdoelen.js";
import { leesKost } from "./betaaldlezen.js";
import { GeenAntwoord, haalEnVergelijk } from "./bestandproef.js";
import { aanbieder, betaaldeKlasse, plekVan, plekkenVan, type Lijsten, type Tempo } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { vastVerkeer } from "./tarieven.js";
import { duurVak, vakTijden, vakVan } from "./vakken.js";
import { verwijzing } from "./verwijzingen.js";

/** De klok van een opslag kan iets anders lopen dan die van ons. */
const SPELING = 3600e3;
/** Zoveel halen we per ronde hooguit op om na te kijken. Is de schijf bijna vol, dan geldt dat niet. */
export const LEES_MAX = 5e9;
/** Waar lezen het minst kost eerst. Weten we de prijs niet, dan als laatste. */
const leesprijs = (s: ObjectStore, duur: boolean) => (s.config.eigen || s.config.type === "fs" ? 0 : (vastVerkeer("opslag", aanbieder(s.config) ?? "")?.gb ?? 1) + (duur ? betaaldeKlasse(s.config)?.ophalen ?? 1 : 0));

export interface Bestand { rel: string; /** Zo groot als het in de opslag hoort te staan. */ grootte: number; klein?: number; /** Sinds wanneer het op deze schijf staat. */ mtime: number }

/** `alleenBewezen`: niets ophalen, alleen rekenen met wat al is nagekeken. `rust`: even wachten als de server het druk heeft. */
export function nakijker(svc: ClusterService, l: Lijsten, o: { alleenBewezen?: boolean; rust?: () => Promise<void> } = {}) {
  const tijden = new Map<string, number[]>(), configs = new Map(svc.stores.map((s) => [s.name, s.config])), sinds = new Map(perPlek(svc, "terug").map((p) => [p.store, p.vanaf]));
  let gelezen = 0;
  const duur = (s: ObjectStore, rel: string) => leesKost(s.config, l.get(s.name)?.get(rel)?.klasse);
  /** Was dit vak helemaal goed nadat het bestand er kwam, in de opslag en hier? Waar lezen geld kost telt alleen wat daar zelf is gelezen. */
  const bewezen = (s: ObjectStore, rel: string, at: number | undefined, mtime: number) => {
    if (!at) return false;
    const k = duur(s, rel) ? duurVak(kenmerk(s.config)) : kenmerk(s.config);
    let t = tijden.get(k); if (!t) tijden.set(k, (t = vakTijden(svc.db!, k, sinds.get(s.name) ?? null)));
    return t[vakVan(rel)] > Math.max(at, mtime) + SPELING;
  };
  async function leesNa(s: ObjectStore, b: Bestand): Promise<boolean> {
    const r = svc.db && verwijzing(svc.db, b.rel); if (!r) return false;
    gelezen += b.grootte; await o.rust?.();
    try { return (await haalEnVergelijk(s, svc.keys.blobs!, r)) !== null; } catch (e) {
      if (!(e instanceof GeenAntwoord) && !(e instanceof InArchief) && svc.due(`kopieStuk:${s.name}`, 6 * 3600e3)) console.warn(`Een kopie in ${s.name} klopt niet. Het bestand blijft op deze server staan.`);
      return false;
    }
  }
  return {
    /** De opslagplaatsen waar dit bestand goed staat, of null: laat het staan. */
    async waarGoed(b: Bestand, t: Tempo, krap: boolean): Promise<ObjectStore[] | null> {
      const p = plekkenVan(l, configs, b.rel, b.grootte, b.klein), winkel = (naam: string) => svc.stores.find((s) => s.name === naam)!;
      // Zelf in het diepe archief gezet: daar is niets te lezen zonder uren te wachten, en dat was de keuze.
      if (t.diep) return p.length >= 2 ? p.map((x) => winkel(x.naam)) : null;
      if (new Set(p.map((x) => x.plek)).size < 2) return null;
      const goed = new Map<string, ObjectStore>(), direct = p.filter((x) => x.direct).map((x) => ({ ...x, s: winkel(x.naam) })).map((x) => ({ ...x, al: bewezen(x.s, b.rel, x.at, b.mtime) }));
      for (const x of direct.sort((a, z) => Number(z.al) - Number(a.al) || leesprijs(a.s, duur(a.s, b.rel)) - leesprijs(z.s, duur(z.s, b.rel)))) {
        if (goed.size >= 2) break;
        if (goed.has(x.plek) || (!x.al && o.alleenBewezen) || (!x.al && !krap && gelezen + b.grootte > LEES_MAX)) continue;
        if (x.al || await leesNa(x.s, b)) goed.set(x.plek, x.s);
      }
      // Koos iemand voor een back-up in het archief, dan is die de tweede plek. De standaard rekent daar niet op.
      const archief = goed.size === 1 && !t.zonderKosten ? p.find((x) => !x.direct && !goed.has(x.plek)) : undefined;
      if (archief) goed.set(archief.plek, winkel(archief.naam));
      return goed.size >= 2 ? [...goed.values()] : null;
    },
    /** Is een kopie in een andere stad dan deze opslag al nagekeken? Haalt niets op. */
    eldersGoed: (s: ObjectStore, rel: string, grootte: number) => plekkenVan(l, configs, rel, grootte).some((x) => x.direct && x.plek !== plekVan(s.config) && bewezen(svc.stores.find((y) => y.name === x.naam)!, rel, x.at, 0)),
  };
}

/** Vlak voor het wissen nog eens vragen of het er echt staat. Geeft een van de twee geen antwoord, dan blijft het bestand hier. */
export async function staatErNog(stores: ObjectStore[], rel: string): Promise<boolean> {
  for (const s of stores) if (!(await s.head(`blobs/${rel}`).catch(() => false))) return false;
  return stores.length >= 2;
}
