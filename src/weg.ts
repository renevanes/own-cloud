/**
 * Hetzelfde adres kan op veel manieren geschreven worden: `/api/x` is ook `/%61pi/x`. De route wordt dan gewoon gevonden, maar een controle die naar het begin
 * van het adres kijkt ziet iets anders. Daarom krijgt elk adres eerst zijn gewone schrijfwijze: letters, cijfers en - . _ ~ staan er altijd als zichzelf
 * (RFC 3986, 6.2.2.2). Wat iets anders betekent als het uitgeschreven staat, zoals een schuine streep, blijft zoals het is.
 */
export function gewoonAdres(url: string): string {
  const hek = url.indexOf("#"), heel = hek < 0 ? url : url.slice(0, hek);
  if (!heel.includes("%")) return heel;
  const vraag = heel.indexOf("?"), pad = vraag < 0 ? heel : heel.slice(0, vraag);
  return pad.replace(/%([0-9a-f]{2})/gi, (zo, hex: string) => { const t = String.fromCharCode(parseInt(hex, 16)); return /[A-Za-z0-9\-._~]/.test(t) ? t : zo; }) + heel.slice(pad.length);
}
/** Voor Fastify: `Fastify({ rewriteUrl, … })`. */
export const rewriteUrl = (req: { url?: string }) => gewoonAdres(req.url || "/");
