/**
 * 'back-ups-uitdunnen': bij Scaleway mag de sleutel van je cloud niets wissen (extraopslag.ts), dus daar kan je cloud oude back-ups niet zelf weghalen
 * (src/cluster/uitdunnen.ts). Dit doet het met de sleutel van de eigenaar, die alleen in GitHub staat en daar elke keer om goedkeuring vraagt.
 * Het gebeurt alleen volgens het schema dat de eigenaar bij Back-ups koos, en met de losse back-ups die over hun einddatum zijn. Je cloud zet dat zelf klaar
 * in zijn versleutelde stand (`opruimen` in service.ts); staat daar niets, dan gebeurt er niets.
 *
 * Het logboek van deze actie is openbaar: geen aantallen, geen grootte en geen namen van back-ups. Die staan in de app, bij Back-ups.
 */
import { leesSchema } from "../cluster/bewaarschema.js";
import { S3Store, type StoreConfig } from "../cluster/stores.js";
import { dunUit, haalWeg } from "../cluster/uitdunnen.js";

/** Wat er weg mag, per opslagplaats bij naam. `vanaf`: eerder niet, want de eigenaar kan zich nog bedenken. */
export interface Opruimen { vanaf: number; schemas: Record<string, unknown>; los: string[] }

export async function dunBackupsUit(x: { stores: StoreConfig[]; eigenaar: { accessKey: string; secretKey: string }; opruimen?: Opruimen; log: (s: string) => void; nu?: number }): Promise<boolean> {
  const nu = x.nu ?? Date.now(), schemaVan = (naam: string) => { const s = leesSchema(x.opruimen?.schemas[naam]); return s?.alles && nu >= x.opruimen!.vanaf ? s : null; };
  const plekken = x.stores.filter((s) => s.type === "s3" && s.purpose === "backup" && s.name.startsWith("scaleway")), los = (x.opruimen?.los ?? []).filter((k) => /^db\/los\/[\d-]+\.snap$/.test(k));
  if (!los.length && !plekken.some((s) => schemaVan(s.name))) {
    const s = x.opruimen && nu < x.opruimen.vanaf; x.log(`○ ${s ? "Het schema is net gekozen of veranderd en gaat morgen in" : "Je cloud bewaart nu altijd alles"}. Er is niets gewist. Kies in de app bij Back-ups hoe lang ze blijven.`); return true;
  }
  let goed = true;
  for (const c of plekken) try {
    const s = new S3Store({ ...c, ...x.eigenaar }), schema = schemaVan(c.name), staan = new Set((await s.list("db/los/")).map((o) => o.key)), weg = los.filter((k) => staan.has(k));
    const uit = schema ? await dunUit(s, schema, nu) : null, losWeg = !weg.length || (await haalWeg(s, weg));
    if (uit === "dicht" || !losWeg) { goed = false; x.log(`✗ ${c.name}: wat weg mag staat nog op slot, of jouw sleutel mag hier niets wissen`); continue; }
    x.log(uit?.snapshots.length || uit?.segments.length || weg.length ? `✓ ${c.name}: wat niet meer hoeft te blijven is weg` : `○ ${c.name}: er is niets om weg te halen`);
  } catch (e) { goed = false; x.log(`✗ ${c.name}: ${(e as Error).message}`); }
  return goed;
}
