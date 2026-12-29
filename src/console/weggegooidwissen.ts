// taal: niet vertalen (alleen voor het logboek in GitHub)
/**
 * Tweede deel van 'back-ups-uitdunnen': weggegooide bestanden (src/cluster/weggegooid.ts) wissen waar de sleutel van je cloud niets mag wissen, met de sleutel
 * van de eigenaar. Je cloud zet er elke maand een versleutelde lijst neer van wat weg mag (weggegooidronde.ts). Hier komt geen inhoud van je cloud langs.
 *
 * Wie in je cloud inbreekt zou die lijst kunnen vervalsen. Daarom gaat er alleen iets weg wat al twee weken op een lijst staat, met de datum van de aanbieder,
 * en wat er zelf langer staat dan de tijd die de eigenaar koos. Hield iemand na de lijst nog een oudere back-up vast, dan telt die lijst niet meer. Wat verdwijnt en toch nog nodig is, zet je cloud er bij de volgende controle opnieuw neer.
 *
 * Het logboek is openbaar: geen aantallen en geen grootte.
 */
import { openJson } from "../cluster/crypto.js";
import { S3Store, type StoreConfig } from "../cluster/stores.js";
import { DAG, LIJSTEN, perMap, WACHT, WEGDAGEN, type Weggooikeuze, type Weglijst } from "../cluster/weggegooid.js";

export async function wisWeggegooid(x: { stores: StoreConfig[]; eigenaar: { accessKey: string; secretKey: string }; sleutel: Buffer; keuze?: Weggooikeuze; log: (s: string) => void; nu?: number }): Promise<boolean> {
  const dagen = x.keuze?.dagen ?? 0; if (!WEGDAGEN.some((d) => d === dagen)) { x.log("○ Wat je weggooide blijft in je back-ups. Er is niets gewist. Kies eerst in de app bij Regels hoe lang dat mag blijven."); return true; }
  const nu = x.nu ?? Date.now(); let goed = true;
  for (const c of x.stores.filter((s) => s.type === "s3" && s.purpose === "backup" && s.name.startsWith("scaleway"))) try {
    const s = new S3Store({ ...c, ...x.eigenaar }), lijst = (await s.list(LIJSTEN)).filter((o) => o.key.endsWith(".enc") && o.at && o.at <= nu - WACHT && o.at > x.keuze!.vanaf).sort((a, b) => b.at! - a.at!)[0];
    const inhoud = lijst && await s.getBuffer(lijst.key), l = inhoud ? openJson<Weglijst>(x.sleutel, inhoud, LIJSTEN) : null, mag = new Set(l && l.dagen >= dagen ? l.weg : []);
    const weg = mag.size ? (await s.list("blobs/")).filter((o) => mag.has(o.key.slice(6)) && o.at && o.at <= nu - dagen * DAG).map((o) => o.key.slice(6)) : [];
    let mocht = true; for (const [map, keys] of perMap(weg)) mocht &&= await s.wisVersies(map, keys);
    if (!mocht) { goed = false; x.log(`✗ ${c.name}: jouw sleutel mag hier ook niets wissen`); continue; }
    x.log(weg.length ? `✓ ${c.name}: weggegooide bestanden zijn voorgoed gewist` : `○ ${c.name}: er staat nog geen weggegooid bestand lang genoeg op de lijst`);
  } catch (e) { goed = false; x.log(`✗ ${c.name}: ${(e as Error).message}`); }
  return goed;
}
