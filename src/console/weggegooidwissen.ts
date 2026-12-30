// taal: niet vertalen (alleen voor het logboek in GitHub)
/**
 * Het tweede deel van back-ups opruimen (backupsuitdunnen.ts): weggegooide bestanden (src/cluster/weggegooid.ts) wissen waar de sleutel van je cloud niets mag wissen, met de sleutel
 * van de eigenaar. Je cloud zet er elke maand een versleutelde lijst neer van wat weg mag (weggegooidronde.ts). Hier komt geen inhoud van je cloud langs.
 *
 * Wie in je cloud inbreekt zou die lijst kunnen vervalsen. Daarom gaat er alleen iets weg wat al twee weken op een lijst staat, met de datum van de aanbieder,
 * en wat er zelf langer staat dan de tijd die de eigenaar koos. Hield iemand na de lijst nog een oudere back-up vast, dan telt die lijst niet meer. Wat verdwijnt en toch nog nodig is, zet je cloud er bij de volgende controle opnieuw neer.
 *
 * Het logboek van de actie in GitHub is openbaar: geen aantallen en geen grootte.
 */
import { openJson } from "../cluster/crypto.js";
import { S3Store, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { DAG, LIJSTEN, perMap, WACHT, WEGDAGEN, type Weggooikeuze, type Weglijst } from "../cluster/weggegooid.js";
import { alleenEigenaar, alsEigenaar, type Eigenaar } from "./backupsuitdunnen.js";

interface Wissen { sleutel: Buffer; keuze?: Weggooikeuze; nu: number }
export const wegKeuze = (k?: Weggooikeuze) => (WEGDAGEN.some((d) => d === k?.dagen) ? k!.dagen : 0);
/** Welke weggegooide bestanden er in deze opslagplaats nu weg mogen. */
export async function watWeg(s: ObjectStore, { sleutel, keuze, nu }: Wissen): Promise<{ rel: string; size: number }[]> {
  const dagen = wegKeuze(keuze); if (!dagen) return [];
  const lijst = (await s.list(LIJSTEN)).filter((o) => o.key.endsWith(".enc") && o.at && o.at <= nu - WACHT && o.at > keuze!.vanaf).sort((a, b) => b.at! - a.at!)[0];
  const inhoud = lijst && await s.getBuffer(lijst.key), l = inhoud ? openJson<Weglijst>(sleutel, inhoud, LIJSTEN) : null, mag = new Set(l && l.dagen >= dagen ? l.weg : []);
  return mag.size ? (await s.list("blobs/")).filter((o) => mag.has(o.key.slice(6)) && o.at && o.at <= nu - dagen * DAG).map((o) => ({ rel: o.key.slice(6), size: o.size })) : [];
}
/** Weg, met alle oude versies. false = deze sleutel mag hier niets wissen. */
export async function wisBestanden(s: S3Store, rels: string[]): Promise<boolean> {
  for (const [map, keys] of perMap(rels)) if (!(await s.wisVersies(map, keys))) return false;
  return true;
}

export async function wisWeggegooid(x: { stores: StoreConfig[]; eigenaar: (s: StoreConfig) => Promise<Eigenaar>; sleutel: Buffer; keuze?: Weggooikeuze; log: (s: string) => void; nu?: number }): Promise<boolean> {
  if (!wegKeuze(x.keuze)) { x.log("○ Wat je weggooide blijft in je back-ups. Er is niets gewist. Kies eerst in de app bij Regels hoe lang dat mag blijven."); return true; }
  const nu = x.nu ?? Date.now(); let goed = true;
  for (const c of alleenEigenaar(x.stores)) try {
    await alsEigenaar(c, await x.eigenaar(c), async (s) => {
      const weg = (await watWeg(s, { ...x, nu })).map((w) => w.rel);
      if (!(await wisBestanden(s, weg))) { goed = false; return x.log(`✗ ${c.name}: jouw sleutel mag hier ook niets wissen`); }
      x.log(weg.length ? `✓ ${c.name}: weggegooide bestanden zijn voorgoed gewist` : `○ ${c.name}: er staat nog geen weggegooid bestand lang genoeg op de lijst`);
    });
  } catch (e) { goed = false; x.log(`✗ ${c.name}: ${(e as Error).message}`); }
  return goed;
}
