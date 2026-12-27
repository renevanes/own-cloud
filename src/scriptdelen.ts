/** De scripts in een webpagina, in één keer van voor naar achter gelezen: ook een pagina die met opzet niet klopt, is dan zo klaar. */
export interface Scriptdeel { /** Alles tussen <script en >. */ kop: string; inhoud: string }
export function scriptsIn(html: string): Scriptdeel[] {
  const begin = /<script\b([^<>]*)>/gi, eind = /<\/script\s*>/gi, uit: Scriptdeel[] = [];
  for (let m; (m = begin.exec(html));) {
    eind.lastIndex = begin.lastIndex;
    const e = eind.exec(html); if (!e) break;
    uit.push({ kop: m[1], inhoud: html.slice(begin.lastIndex, e.index) });
    begin.lastIndex = eind.lastIndex;
  }
  return uit;
}
/** Wat een pagina over zichzelf vertelt voor zoekmachines (schema.org): een recept, de tekst van een artikel. */
export function gegevensIn(html: string): unknown[] {
  return scriptsIn(html).filter((s) => /application\/ld\+json/i.test(s.kop) && s.inhoud.length <= 2_000_000).flatMap((s) => { try { return [JSON.parse(s.inhoud)]; } catch { return []; } });
}
