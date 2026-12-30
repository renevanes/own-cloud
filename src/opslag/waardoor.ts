import type { Onderdeel } from "./schijf.js";
import type { Vult } from "./verloop.js";

/** Zo heet een onderdeel midden in een zin. */
const IN_ZIN: Record<Onderdeel, string> = {
  mail: "mail", bijlagen: "bijlagen bij mail", fotos: "foto's", videos: "video's", bestanden: "bestanden", versies: "oude versies van bestanden", weg: "prullenbak en spam", kluis: "de kluis", appbackups: "back-ups van andere apps",
  database: "de database", app: "de applicatie zelf", assistent: "de assistent", virus: "de virusscanner", import: "bestanden van een overstap", tijdelijk: "tijdelijke bestanden", resten: "resten die weg kunnen", oud: "oude databases", overig: "overige bestanden", systeem: "het systeem van de server",
};
const gb = (n: number) => `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;

/** Waardoor een schijf vol raakt, als zinnen achter hoeveel er vrij is. Leeg zolang er niet gemeten is, of bij een server met een nieuwere versie die iets noemt wat we niet kennen. */
export function waardoor(v: Vult | undefined): string {
  if (!v || !IN_ZIN[v.meest.id]) return "";
  const g = v.groei && IN_ZIN[v.groei.id] ? v.groei : undefined;
  const meest = IN_ZIN[v.meest.id], hoeveel = gb(v.meest.bytes);
  // Allebei de zinnen in één stuk: zo vindt de vertaling (taal/berichten.ts) waar de eerste ophoudt.
  return g ? `De meeste ruimte gaat op aan ${meest} (${hoeveel}). Het hardst groeide in ${g.dagen === 1 ? "één dag" : `${g.dagen} dagen`}: ${IN_ZIN[g.id]} (${gb(g.bytes)} erbij).` : `De meeste ruimte gaat op aan ${meest} (${hoeveel}).`;
}
