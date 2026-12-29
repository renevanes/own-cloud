/**
 * Oude back-ups weghalen waar je cloud dat niet mag. Bij Scaleway kan de sleutel van je cloud niets wissen (extraopslag.ts), dus daar kan je cloud oude back-ups niet
 * zelf weghalen (src/cluster/uitdunnen.ts). Dit doet het met de sleutel van de eigenaar: in Beheer (opruimen.ts), of met 'back-ups-uitdunnen' in GitHub, dat elke
 * keer om goedkeuring vraagt.
 * Het gebeurt alleen volgens het schema dat de eigenaar bij Back-ups koos, en met de losse back-ups die over hun einddatum zijn. Je cloud zet dat zelf klaar
 * in zijn versleutelde stand (`opruimen` in service.ts); staat daar niets, dan gebeurt er niets.
 *
 * Het logboek van de actie in GitHub is openbaar: geen aantallen, geen grootte en geen namen van back-ups. Die staan in de app, bij Back-ups.
 */
import { leesSchema, type Schema } from "../cluster/bewaarschema.js";
import { aanbieder } from "../cluster/lagen.js";
import { S3Store, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { dunUit, haalWeg } from "../cluster/uitdunnen.js";

/** Wat er weg mag, per opslagplaats bij naam. `vanaf`: eerder niet, want de eigenaar kan zich nog bedenken. */
export interface Opruimen { vanaf: number; schemas: Record<string, unknown>; los: string[] }

/** De back-ups waar alleen de eigenaar iets kan wissen. */
export const alleenEigenaar = (stores: StoreConfig[]) => stores.filter((s) => s.type === "s3" && s.purpose === "backup" && aanbieder(s) === "scaleway");
/** Het schema dat nu voor deze opslagplaats geldt, of null als er niets weg mag. */
export function schemaNu(o: Opruimen | undefined, naam: string, nu: number): Schema | null { const s = leesSchema(o?.schemas[naam]); return s?.alles && nu >= o!.vanaf ? s : null; }
export const losseWeg = (o: Opruimen | undefined) => new Set((o?.los ?? []).filter((k) => /^db\/los\/[\d-]+\.snap$/.test(k)));
export const losHier = async (s: ObjectStore, o: Opruimen | undefined) => { const los = losseWeg(o); return los.size ? (await s.list("db/los/")).filter((x) => los.has(x.key)) : []; };

export async function dunBackupsUit(x: { stores: StoreConfig[]; eigenaar: { accessKey: string; secretKey: string }; opruimen?: Opruimen; log: (s: string) => void; nu?: number }): Promise<boolean> {
  const nu = x.nu ?? Date.now(), plekken = alleenEigenaar(x.stores);
  if (!losseWeg(x.opruimen).size && !plekken.some((s) => schemaNu(x.opruimen, s.name, nu))) {
    const s = x.opruimen && nu < x.opruimen.vanaf; x.log(`○ ${s ? "Het schema is net gekozen of veranderd en gaat morgen in" : "Je cloud bewaart nu altijd alles"}. Er is niets gewist. Kies in de app bij Back-ups hoe lang ze blijven.`); return true;
  }
  let goed = true;
  for (const c of plekken) try {
    const s = new S3Store({ ...c, ...x.eigenaar }), schema = schemaNu(x.opruimen, c.name, nu), los = await losHier(s, x.opruimen), uit = schema ? await dunUit(s, schema, nu) : null;
    if (uit === "dicht" || !(await haalWeg(s, los.map((o) => o.key)))) { goed = false; x.log(`✗ ${c.name}: wat weg mag staat nog op slot, of jouw sleutel mag hier niets wissen`); continue; }
    x.log(uit?.snapshots.length || uit?.segments.length || los.length ? `✓ ${c.name}: wat niet meer hoeft te blijven is weg` : `○ ${c.name}: er is niets om weg te halen`);
  } catch (e) { goed = false; x.log(`✗ ${c.name}: ${(e as Error).message}`); }
  return goed;
}
