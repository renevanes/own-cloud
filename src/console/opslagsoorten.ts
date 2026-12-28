/**
 * 'opslagsoorten': kijkt bij de aanbieder zelf of bewaren in een goedkopere soort echt werkt (src/cluster/lagen.ts), met een klein
 * testbestand en met de sleutels die je cloud zelf gebruikt. Aan je eigen bestanden verandert niets. In een back-up blijft het
 * testbestand staan: daar wist Eigen Cloud niets, behalve oude back-ups als de eigenaar daar bij Regels voor kiest.
 *
 * Het logboek van deze actie is openbaar: geen aantallen, geen grootte, geen namen van bestanden.
 */
import crypto from "node:crypto";
import { klasse, laagVan } from "../cluster/lagen.js";
import { S3Store, type StoreConfig } from "../cluster/stores.js";

const PAD = "test/opslagsoort";

export async function kijkOpslagsoorten(stores: StoreConfig[], log: (s: string) => void): Promise<boolean> {
  let goed = true;
  for (const c of stores) {
    const k = klasse(c, "zuinig");
    if (c.type !== "s3" || !k) { log(`○ ${c.name}: deze aanbieder heeft maar één soort opslag`); continue; }
    const s = new S3Store(c), inhoud = crypto.randomBytes(200 * 1024), sleutel = `${PAD}-${crypto.randomBytes(4).toString("hex")}`;
    const werk = c.purpose === "replica";
    let staatEr = false;
    try {
      const versies = await s.versiebeheer();
      if (werk && versies) { goed = false; log(`✗ ${c.name}: bewaart oude versies, dus je cloud verplaatst hier niets`); continue; }
      // Net als je cloud: in de werkopslag achteraf verplaatsen, in een back-up meteen in de goedkopere soort schrijven.
      await s.put(sleutel, inhoud, inhoud.length, werk ? undefined : k.naam);
      staatEr = true;
      if (werk) await s.zetKlasse(sleutel, k.naam);
      const nu = (await s.list(sleutel)).find((o) => o.key === sleutel)?.klasse;
      if (nu !== k.naam) throw new Error(`het testbestand staat in ${nu ?? "een onbekende soort"} in plaats van ${k.naam}`);
      if (!(await s.getBuffer(sleutel))?.equals(inhoud)) throw new Error("het testbestand komt niet hetzelfde terug");
      log(`✓ ${c.name}: ${werk ? "verplaatsen naar" : "schrijven in"} de goedkopere soort werkt, en teruglezen ook`);
      const echt = (await s.list("blobs/")).some((o) => laagVan(o.klasse) !== "gewoon");
      log(echt ? `✓ ${c.name}: er staan al bestanden van jou in een goedkopere soort` : `○ ${c.name}: er staan nog geen bestanden van jou in een goedkopere soort`);
    } catch (e) { goed = false; log(`✗ ${c.name}: ${(e as Error).message}`); }
    finally { if (staatEr && werk) await s.delete(sleutel).catch(() => log(`! ${c.name}: het testbestand opruimen lukte niet`)); }
  }
  return goed;
}
