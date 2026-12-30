/**
 * De oefening: kan het ook als al mijn servers weg zijn? Je cloud huurt zelf een lege server, haalt zich daar terug uit één back-up, zet er een reserve
 * naast, laat de eerste uitvallen en meet hoe snel de reserve het overneemt. Daarna gaat alles weer weg. De delen:
 *
 *  - regie.ts: op de leider van je echte cloud. Maakt en wist de servers, bewaakt de tijd en de kosten, en schrijft de uitslag op.
 *  - server.ts: op de tijdelijke servers. Die draaien de gewone cloud, met een eigen naam en eigen sleutels; dit bestand haalt vooraf de gegevens terug,
 *    doet het netwerk dicht en laat weten hoe ver hij is.
 *  - overstap.ts en proefcloud.ts: het tweede deel. Een kleine cloud met verzonnen gegevens gaat bij een andere aanbieder verder, en de oude gaat op slot.
 *  - soort.ts: wat ze elkaar vertellen. Alleen versleuteld, via een tijdelijke map in een opslagplaats van je cloud; ze praten nooit rechtstreeks.
 */
import { deriveKey, openJson, parseKey, sealJson } from "../crypto.js";
import type { Gemist } from "../recovery.js";
import type { StoreConfig } from "../stores.js";
import type { Inhoud } from "../testuitslag.js";

/** In de configuratie van een tijdelijke server: dit is een oefening, en dit is jouw deel. */
export type Oefening =
  | { rol: "eerste"; /** Hieruit komt je cloud terug, en nergens anders uit. Weg zodra dat gelukt is. */ haal?: { bron: StoreConfig; dbKey: string; blobKey: string } }
  /** Zonder een derde stem neemt niemand het vanzelf over. `opslag`: dat is de opslag met de tijdelijke map (opslagstem/). Kan die het niet, dan draait er een scheidsrechter mee op de reserve. */
  | { rol: "reserve"; opslag?: true; getuige: { id: string; token: string } }
  | { rol: "getuige" }
  /** Een kleine cloud met alleen verzonnen gegevens, die van aanbieder naar aanbieder gaat (overstap.ts en proefcloud.ts). `nr`: de hoeveelste plek dit is, vanaf 0. */
  | { rol: "overstap"; nr: number };
/** Een server die mag aansluiten bij de eerste; die leest dit uit `leden`. */
export interface Lid { id: string; kind: "data" | "witness"; clusterUrl: string; hash: string; /** Samen met deze server beslist de opslag mee. */ opslag?: true }
/** Wie er besliste dat de reserve het over mocht nemen, toen de eerste server wegviel. */
export type Scheids = "opslag" | "server";

export type Stap = "database" | "bestanden" | "starten" | "klaar" | "aansluiten" | "bij" | "overgenomen" | "mis" | /** De proefcloud kijkt na wat hij van de vorige plek hoort te hebben. */ "nakijken" | /** Hij is weer aangezet. */ "terug" | /** Hij neemt niets meer aan. */ "slot";
/** Wat een tijdelijke server steeds laat weten. */
export interface Melding {
  at: number; stap: Stap; /** Bij `mis`: waar het misging. */ bij?: Stap; fout?: string; gedaan?: number; van?: number;
  /** Van de eerste: wat er terugkwam, en hoe lang elk deel duurde (ms). */
  seq?: number; lastTs?: number | null; blobs?: { total: number; checked: number; missing: number; damaged: number; stil?: number; mis?: Gemist[]; archief: number; bytes: number }; inhoud?: Inhoud;
  duur?: { database?: number; bestanden?: number; starten?: number };
  /** De eerste telt steeds door en slaat dat op; dit getal was bevestigd. De reserve zegt na het overnemen welk getal hij had. */
  tel?: number;
  /** Van de reserve: zo lang kon er niets worden opgeslagen (ms), en wie de derde stem had. */ stil?: number; scheids?: Scheids;
  /** Van de proefcloud die van aanbieder wisselt: hoeveel dingen er van de vorige plekken moesten zijn en hoeveel er waren, en bij welk getal van `tel` hij begon. */
  proef?: { hoort: number; er: number; vond: number };
  /** Van een oude proefcloud die op slot ging: hoelang dat duurde (ms), en of hij daarvoor nog even leidde. */ slot?: { na: number; leidde: boolean };
}

/** De bestanden in de tijdelijke map. `plek0` tot en met `plek2`: van de proefcloud op elke plek. */
export const VAK = { eerste: "stand/eerste.enc", reserve: "stand/reserve.enc", leden: "leden.enc", plek0: "stand/plek0.enc", plek1: "stand/plek1.enc", plek2: "stand/plek2.enc" } as const;
export const PLEKVAK = ["plek0", "plek1", "plek2"] as const;
const slot = (masterKey: string) => deriveKey(parseKey(masterKey), "oefening");
export const verpak = (masterKey: string, vak: keyof typeof VAK, wat: Melding | Lid[]) => sealJson(slot(masterKey), wat, vak);
export const pakUit = <T extends Melding | Lid[]>(masterKey: string, vak: keyof typeof VAK, b: Buffer) => openJson<T>(slot(masterKey), b, vak);
