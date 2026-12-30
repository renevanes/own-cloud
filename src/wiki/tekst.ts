/** De tekst van een pagina lezen. Zelfde code als het scherm: web/shared/wikitekst.js. */
interface Wikitekst {
  kaleTekst(tekst: string): string;
  uitGewoon(tekst: string): string;
  adressenIn(tekst: string): string[];
  bijlagenIn(tekst: string): number[];
  dingVan(adres: string): { soort: string; id: string } | null;
  zetVink(regel: string, aan: boolean): string | null;
}
export const { kaleTekst, uitGewoon, adressenIn, bijlagenIn, dingVan, zetVink } = await import(new URL("../../web/shared/wikitekst.js", import.meta.url).href) as Wikitekst;
