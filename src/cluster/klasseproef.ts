/**
 * Voordat er voor het eerst bestanden van mensen naar de goedkope klasse van een opslag gaan, doet je cloud het voor met een klein eigen bestand: erin,
 * naar de goedkope klasse, terug naar gewoon, en weer weg. Na elke stap kijkt hij of de klasse en de inhoud kloppen. Lukt er iets niet, dan blijft alles
 * in de gewone klasse staan, zegt Opslag en kosten waarom, en volgt er een dag later een nieuwe poging.
 */
import crypto from "node:crypto";
import { kanWarmer, klasse, laagVan } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { kenmerk, type ObjectStore, type StoreConfig } from "./stores.js";

/** Bij welke stap het misging. */
export type Stap = "schrijven" | "heen" | "terug" | "inhoud" | "wissen";
export interface Proef { at: number; /** De klasse die is geprobeerd. */ klasse: string; fout: Stap | null }
const PROEF = "opslag_proef", OPNIEUW = 864e5, GROOTTE = 200 * 1024;
/** Steeds hetzelfde bestand: bleef er een staan omdat de server uitviel, dan ruimt de volgende poging het op. */
const SLEUTEL = "test/goedkoop";

type Lees = { getSetting: (key: string) => string | null | undefined };
const alle = (svc: Lees): Record<string, Proef> => { try { return (JSON.parse(svc.getSetting(PROEF) || "{}") as Record<string, Proef> | null) ?? {}; } catch { return {}; } };
/** De laatste proef met deze opslag en de klasse die er nu geldt, of null als die er niet is. */
export function proefVan(svc: Lees, s: StoreConfig): Proef | null {
  const p = alle(svc)[kenmerk(s)]; return p && p.klasse === klasse(s, "zuinig")?.naam ? p : null;
}

class Mis extends Error { constructor(readonly stap: Stap, waarom: string) { super(waarom); } }
/** Doet het voor in deze opslag. Gooit `Mis` met de stap waar het misging. */
async function doeVoor(s: ObjectStore, naam: string) {
  const inhoud = crypto.randomBytes(GROOTTE);
  const stap = async (wat: Stap, doe: () => Promise<unknown>) => { try { await doe(); } catch (e) { throw e instanceof Mis ? e : new Mis(wat, (e as Error).message); } };
  const klopt = async (wat: Stap, hoort: (k: string | undefined) => boolean) => {
    const o = (await s.list(SLEUTEL)).find((x) => x.key === SLEUTEL);
    if (!o || !hoort(o.klasse)) throw new Mis(wat, `staat in ${o ? o.klasse ?? "STANDARD" : "geen enkele klasse"}`);
    if (!(await s.getBuffer(SLEUTEL))?.equals(inhoud)) throw new Mis("inhoud", "de inhoud komt niet hetzelfde terug");
  };
  try {
    await stap("schrijven", () => s.put(SLEUTEL, inhoud, inhoud.length));
    await stap("heen", async () => { await s.zetKlasse!(SLEUTEL, naam); await klopt("heen", (k) => k === naam); });
    // Precies zoals het met echte bestanden gaat (`weerGewoon` in verdelen.ts).
    await stap("terug", async () => { if (kanWarmer(s.config)) await s.zetKlasse!(SLEUTEL, "STANDARD"); else await s.put(SLEUTEL, inhoud, inhoud.length); await klopt("terug", (k) => laagVan(k) === "gewoon"); });
    await stap("wissen", async () => { await s.delete(SLEUTEL); if (await s.head(SLEUTEL)) throw new Mis("wissen", "het staat er nog"); });
  } catch (e) { await s.delete(SLEUTEL).catch(() => {}); throw e; }
}

/** Mag er iets naar de goedkope klasse van deze opslag? Doet het voor als dat nog nooit lukte. Alleen de leider vraagt dit. */
export async function goedkoopWerkt(svc: ClusterService, s: ObjectStore, nu: number): Promise<boolean> {
  const naam = klasse(s.config, "zuinig")?.naam; if (!naam || !s.zetKlasse) return false;
  const was = proefVan(svc, s.config);
  if (was && !was.fout) return true;
  if (was && nu - was.at < OPNIEUW && was.at <= nu) return false;
  let fout: Stap | null = null;
  try { await doeVoor(s, naam); } catch (e) {
    fout = (e as Mis).stap;
    svc.event("store", `Een klein proefbestand goedkoper bewaren in ${s.name} lukte niet: ${(e as Error).message}. Je eigen bestanden blijven in de gewone klasse.`, "warn");
  }
  if (!svc.raft.isLeader()) return false;
  const er = new Set(svc.stores.map((x) => kenmerk(x.config)));
  svc.setSettingRaw(PROEF, JSON.stringify({ ...Object.fromEntries(Object.entries(alle(svc)).filter(([k]) => er.has(k))), [kenmerk(s.config)]: { at: nu, klasse: naam, fout } satisfies Proef }));
  return !fout;
}
