/**
 * 'back-ups-uitdunnen': bij Scaleway mag de sleutel van je cloud niets wissen (extraopslag.ts), dus daar kan je cloud oude back-ups niet zelf uitdunnen
 * (src/cluster/uitdunnen.ts). Dit doet het met de sleutel van de eigenaar, die alleen in GitHub staat en daar elke keer om goedkeuring vraagt.
 * Het gebeurt alleen als de eigenaar bij Regels een bewaartijd koos, en met die bewaartijd.
 *
 * Het logboek van deze actie is openbaar: geen aantallen en geen grootte. Die staan in de app, bij Back-uptests.
 */
import { S3Store, type StoreConfig } from "../cluster/stores.js";
import { BEWAARDAGEN, dunUit } from "../cluster/uitdunnen.js";

export async function dunBackupsUit(x: { stores: StoreConfig[]; eigenaar: { accessKey: string; secretKey: string }; dagen: number; log: (s: string) => void; nu?: number }): Promise<boolean> {
  if (!BEWAARDAGEN.some((d) => d === x.dagen)) { x.log("○ Je cloud bewaart nu altijd alles. Er is niets gewist. Kies eerst in de app bij Regels hoe lang elke back-up blijft."); return true; }
  let goed = true;
  for (const c of x.stores.filter((s) => s.type === "s3" && s.purpose === "backup" && s.name.startsWith("scaleway"))) try {
    const uit = await dunUit(new S3Store({ ...c, ...x.eigenaar }), x.dagen, x.nu);
    if (uit === "dicht") { goed = false; x.log(`✗ ${c.name}: jouw sleutel mag hier ook niets wissen`); continue; }
    x.log(uit.snapshots.length || uit.segments.length ? `✓ ${c.name}: oude back-ups zijn uitgedund` : `○ ${c.name}: er is nog niets oud genoeg om weg te halen`);
  } catch (e) { goed = false; x.log(`✗ ${c.name}: ${(e as Error).message}`); }
  return goed;
}
