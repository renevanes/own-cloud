/**
 * De oefening: kan het ook als al mijn servers weg zijn? Je cloud huurt zelf een lege server, haalt zich daar terug uit één back-up, zet er een reserve
 * naast, laat de eerste uitvallen en meet hoe snel de reserve het overneemt. Daarna gaat alles weer weg. Drie delen:
 *
 *  - regie.ts: op de leider van je echte cloud. Maakt en wist de servers, bewaakt de tijd en de kosten, en schrijft de uitslag op.
 *  - server.ts: op de tijdelijke servers. Die draaien de gewone cloud, met een eigen naam en eigen sleutels; dit bestand haalt vooraf de gegevens terug,
 *    doet het netwerk dicht en laat weten hoe ver hij is.
 *  - soort.ts: wat ze elkaar vertellen. Alleen versleuteld, via een tijdelijke map in een opslagplaats van je cloud; ze praten nooit rechtstreeks.
 */
import { deriveKey, openJson, parseKey, sealJson } from "../crypto.js";
import type { Gemist } from "../recovery.js";
import type { StoreConfig } from "../stores.js";
import type { Inhoud } from "../testuitslag.js";

/** In de configuratie van een tijdelijke server: dit is een oefening, en dit is jouw deel. */
export type Oefening =
  | { rol: "eerste"; /** Hieruit komt je cloud terug, en nergens anders uit. Weg zodra dat gelukt is. */ haal?: { bron: StoreConfig; dbKey: string; blobKey: string } }
  /** De scheidsrechter draait mee op de reserve: zonder een derde stem neemt niemand het vanzelf over. */
  | { rol: "reserve"; getuige: { id: string; token: string } }
  | { rol: "getuige" };
/** Een server die mag aansluiten bij de eerste; die leest dit uit `leden`. */
export interface Lid { id: string; kind: "data" | "witness"; clusterUrl: string; hash: string }

export type Stap = "database" | "bestanden" | "starten" | "klaar" | "aansluiten" | "bij" | "overgenomen" | "mis";
/** Wat een tijdelijke server steeds laat weten. */
export interface Melding {
  at: number; stap: Stap; /** Bij `mis`: waar het misging. */ bij?: Stap; fout?: string; gedaan?: number; van?: number;
  /** Van de eerste: wat er terugkwam, en hoe lang elk deel duurde (ms). */
  seq?: number; lastTs?: number | null; blobs?: { total: number; checked: number; missing: number; damaged: number; stil?: number; mis?: Gemist[]; archief: number; bytes: number }; inhoud?: Inhoud;
  duur?: { database?: number; bestanden?: number; starten?: number };
  /** De eerste telt steeds door en slaat dat op; dit getal was bevestigd. De reserve zegt na het overnemen welk getal hij had. */
  tel?: number;
  /** Van de reserve: zo lang kon er niets worden opgeslagen (ms). */ stil?: number;
}

/** De bestanden in de tijdelijke map. */
export const VAK = { eerste: "stand/eerste.enc", reserve: "stand/reserve.enc", leden: "leden.enc" } as const;
const slot = (masterKey: string) => deriveKey(parseKey(masterKey), "oefening");
export const verpak = (masterKey: string, vak: keyof typeof VAK, wat: Melding | Lid[]) => sealJson(slot(masterKey), wat, vak);
export const pakUit = <T extends Melding | Lid[]>(masterKey: string, vak: keyof typeof VAK, b: Buffer) => openJson<T>(slot(masterKey), b, vak);
