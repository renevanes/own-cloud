/**
 * Is een opslag geschikt om mee te beslissen? Dat hangt aan één ding: "schrijf dit alleen als er nog staat wat ik las" moet altijd kloppen, ook als er
 * veel tegelijk schrijven. Een opslag die de voorwaarde niet kent, schrijft gewoon, en dan zouden er twee hoofdservers kunnen komen. Daarom probeert
 * elke server het eerst zelf, op een eigen proefbestand, en daarna elke week opnieuw. Ging er ooit één ding mis, dan doet deze opslag niet mee.
 */
import crypto from "node:crypto";
import type { Voorwaardelijk } from "./stem.js";

export type Reden = /** Hij schrijft ook als er iets anders staat. */ "negeert" | /** Twee tegelijk lukten allebei. */ "dubbel" | /** Lezen geeft niet wat er net geschreven is. */ "oud" | /** De voorwaarde wordt altijd geweigerd, of er komt geen merk terug. */ "weigert" | "traag";
export type Uitslag = { goed: true; kaal: boolean; ms: number } | { goed: false; reden: Reden };
const RONDES = 6, TEGELIJK = 8;
const tekst = (wat: string) => Buffer.from(`Proefbestand van Eigen Cloud (${wat}) ${crypto.randomUUID()}`);

/** `maxMs`: zo lang mag één keer schrijven hoogstens duren. Een fout (geen verbinding, geen toegang) is geen uitslag: die gaat door naar wie het vroeg. */
export async function proef(o: Voorwaardelijk, bestand: string, maxMs: number): Promise<Uitslag> {
  const nee = (reden: Reden): Uitslag => ({ goed: false, reden }), lees = async () => (await o.leesMet(bestand, 4 * maxMs)) ?? null;
  // Alleen neerzetten als er niets staat. Een vorige proef kan het bestand hebben laten staan; dan moet dit meteen geweigerd worden.
  const eerst = tekst("begin"), stond = await lees(), gemaakt = await o.zetAls(bestand, eerst, null, 4 * maxMs);
  if (stond ? gemaakt !== null : gemaakt === null) return nee(stond ? "negeert" : "weigert");
  if (!stond && (await o.zetAls(bestand, tekst("nog eens"), null, 4 * maxMs)) !== null) return nee("negeert");
  let nu = await lees(); if (!nu) return nee("oud");
  if (gemaakt && (nu.etag !== gemaakt || !nu.inhoud.equals(eerst))) return nee("oud");
  // Een merk dat niet bestaat moet geweigerd worden, en het echte moet lukken: met of zonder aanhalingstekens, dat verschilt per aanbieder.
  const vals = crypto.createHash("md5").update("vals").digest("hex");
  for (const kaal of [false, true]) if ((await o.zetAls(bestand, tekst("vals"), { etag: vals, kaal }, 4 * maxMs)) !== null) return nee("negeert");
  let kaal: boolean | null = null; const oud = nu.etag;
  for (const k of [false, true]) {
    const t = tekst("wissel"), m = await o.zetAls(bestand, t, { etag: nu.etag, kaal: k }, 4 * maxMs); if (m === null) continue;
    nu = await lees(); if (!nu || nu.etag !== m || !nu.inhoud.equals(t)) return nee("oud");
    kaal = k; break;
  }
  if (kaal === null) return nee("weigert");
  if (nu.etag === oud) return nee("weigert"); // elke wijziging hoort een eigen merk te krijgen
  if ((await o.zetAls(bestand, tekst("verouderd"), { etag: oud, kaal }, 4 * maxMs)) !== null) return nee("negeert");
  // Veel tegelijk met hetzelfde merk: er mag er hooguit één lukken, en dat is dan wat er staat.
  const duur: number[] = []; let raak = 0;
  for (let i = 0; i < RONDES; i++) {
    const { etag } = nu, wie = await Promise.all(Array.from({ length: TEGELIJK }, async () => { const t = tekst("tegelijk"), op = performance.now(), m = await o.zetAls(bestand, t, { etag, kaal }, 4 * maxMs); duur.push(performance.now() - op); return { m, t }; }));
    const won = wie.filter((x) => x.m !== null); if (won.length > 1) return nee("dubbel");
    nu = await lees(); if (!nu) return nee("oud");
    // Lukte er volgens de antwoorden geen, dan kan een verzoek onderweg herhaald zijn: de eerste keer lukte het, en de weigering is van de tweede.
    const staat = wie.find((x) => nu!.inhoud.equals(x.t)); if (won.length ? staat !== won[0] || nu.etag !== won[0].m : !staat && nu.etag !== etag) return nee("oud");
    raak += staat ? 1 : 0;
  }
  if (raak < RONDES / 2) return nee("weigert");
  const ms = Math.round(duur.sort((a, b) => a - b)[Math.floor(duur.length / 2)]);
  return ms > maxMs ? nee("traag") : { goed: true, kaal, ms };
}
