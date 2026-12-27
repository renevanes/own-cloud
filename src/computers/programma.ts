/**
 * Waar je het programma voor je computer ophaalt. Het staat bij de uitgaven van deze repository (computer.yml zet het daar neer); in de
 * lijst staat welk bestand bij welk soort computer hoort. De cloud stuurt de browser erheen, zodat er in de app geen adres vastligt.
 * Het programma werkt zichzelf daarna bij en controleert dan de handtekening van Eigen Cloud (computer/bijwerken).
 */
import { grens } from "../grens.js";
import { fetch } from "../verkeer.js";

const BRON = "https://github.com/renevanes/own-cloud/releases/download/computerprogramma/", BEWAAR = 10 * 60_000;
export const bron = { adres: BRON };
/** windows en mac zijn één bestand; op Linux hangt het af van de soort Linux. `-arm` is voor een computer met een ARM-processor. */
export const PAKKETTEN = ["windows", "windows-arm", "mac", "linux-deb", "linux-deb-arm", "linux-rpm", "linux-rpm-arm"] as const;
export type Pakket = (typeof PAKKETTEN)[number];
const NAAM = /^[\w-]+(\.[\w-]+)*$/;
let lijst: { op: number; van: string; installeren: Partial<Record<Pakket, string>> } | undefined;

export async function programmaAdres(pakket: Pakket): Promise<string> {
  if (!lijst || lijst.van !== bron.adres || Date.now() - lijst.op > BEWAAR) {
    const r = await fetch(`${bron.adres}programma.json`, { signal: grens() }).catch(() => null);
    if (r?.ok) lijst = { op: Date.now(), van: bron.adres, installeren: (await r.json() as { installeren?: Partial<Record<Pakket, string>> }).installeren ?? {} };
    else { await r?.body?.cancel(); if (lijst?.van !== bron.adres) lijst = undefined; } // kan het even niet, dan is de vorige lijst nog goed
  }
  const naam = lijst?.installeren[pakket];
  if (!naam || !NAAM.test(naam)) throw Object.assign(new Error("Het programma is nu niet op te halen. Probeer het straks opnieuw."), { statusCode: 503 });
  return bron.adres + naam;
}
