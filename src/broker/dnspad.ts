/**
 * Wat een cloud via de Dienst van zijn DNS-zone mag aanraken: de zone lezen, en de records (/rrsets/) daarin.
 *
 * Het pad gaat met de toegang van de Dienst naar deSEC, en die toegang geldt voor alle klanten. Daarom staat hier wat mag, en niet wat
 * niet mag: een adres als "rrsets/%2e%2e/%2e%2e/" ziet er onschuldig uit, maar wordt bij het ophalen "twee mappen omhoog" en dus de
 * zone van een ander.
 */
const NAAM = /^(?:@|[A-Za-z0-9_*-]{1,63}(?:\.[A-Za-z0-9_*-]{1,63})*)$/;
const SOORT = /^[A-Za-z0-9]{1,16}$/;

/** Het pad binnen de zone zoals het naar deSEC mag, of null als dit niet mag. */
export function dnsPad(method: string, sub: string): string | null {
  if (sub === "") return method === "GET" ? "" : null;
  if (sub === "rrsets/") return sub;
  const [map, naam, soort, rest, ...meer] = sub.split("/");
  if (map !== "rrsets" || rest !== "" || meer.length || !NAAM.test(naam) || !SOORT.test(soort)) return null;
  return `rrsets/${naam}/${soort}/`;
}
