/**
 * Wat een dienst moet kunnen om bijgehouden te worden (index.ts doet de rest). Elke dienst heeft een eigen bestand: google.ts, onedrive.ts,
 * dropbox.ts, webdav.ts.
 * Een lezer kan alleen lezen: bij de dienst zelf verandert of verdwijnt er nooit iets. Alleen een map die iemand met je deelt om samen in te
 * werken (src/verbonden) kan meer: dan is er ook een `schrijf`.
 */
import type { Readable } from "node:stream";
import type { Inhoud, Koppeling } from "../koppelingen/basis.js";

/** Een bestand of map bij de dienst. Mappen hebben MAP (keuze.ts) als soort. `versie` verandert zodra de inhoud anders is. */
export interface DriveDing { id: string; name: string; mimeType: string; parents?: string[]; size?: string | number; modifiedTime?: string; viewedByMeTime?: string; sha256Checksum?: string; versie?: string; trashed?: boolean; capabilities?: { canDownload?: boolean } }
/** `was`: hetzelfde bestand of dezelfde map had hiervoor dit nummer. */
export interface Verandering { fileId?: string; removed?: boolean; file?: DriveDing; was?: string }
export interface Lijst { dingen: DriveDing[]; blad: string | null }
export interface Lezer {
  /** Zo heet het in een zin en als map in Bestanden: "Google Drive". */
  naam: string;
  /** Kan van alles zijn. Dan heet het zo in een zin ("Je opslag is binnen"), en de map in Bestanden naar de server. */
  zin?: string;
  /** Komt achter de naam van een bestand dat ook hier gewijzigd is: "Brief (Google).txt". */
  merk: string;
  /** Nog een manier om dezelfde dienst te koppelen: staat op het scherm van die andere. */
  bij?: string;
  /** Het soort melding en het scherm. */
  soort: string; scherm: string;
  /** Pas gebruiken als alle servers deze versie draaien. */
  functie: string;
  /** Kan hetzelfde al via een export van de dienst binnen zijn, met net een andere inhoud? Dan telt ook de plek met de datum. */
  export: boolean;
  wortel: (k: Koppeling) => Promise<string>;
  /** Vanaf dit punt vragen we straks wat er veranderde. */
  beginToken: (k: Koppeling) => Promise<string>;
  /** Een blad van alles wat er staat. Met `in` alleen wat in die map staat; `mappen` = alleen mappen. */
  lijst: (k: Koppeling, blad: string | null, o?: { in?: string; mappen?: boolean }) => Promise<Lijst>;
  /** `alles`: iemand vroeg erom, dus sla niets over. */
  veranderd: (k: Koppeling, token: string, o: { alles: boolean }) => Promise<{ lijst: Verandering[]; verder: string | null; volgende: string | null }>;
  /** Met `bereik` ("bytes=0-99") alleen dat stuk, als de dienst dat kan: zie `gelukt`. Zonder is het altijd het hele bestand. */
  inhoud: (k: Koppeling, d: { drive_id: string; soort: string }, bereik?: string) => Promise<Inhoud>;
  /** Waar iemand dit bij de dienst zelf opent, in de browser. `account` is het adres waarmee er is aangemeld. null = we weten geen adres. */
  openDaar?: (k: Koppeling, d: { drive_id: string; is_map: number }, account: string) => Promise<string | null>;
  /** `veranderd` noemt zelf ook alles wat er in een nieuwe map staat. */
  mappenZelf?: boolean;
  /** Ook alvast voor iemand die zijn uitnodiging nog niet gebruikte. */
  vooraf?: boolean;
  /** Van een persoon in plaats van een dienst: dan staat er "Dit staat bij Piet". */
  vanMens?: boolean;
  /** Kan er daar ook iets veranderd worden? Alleen als degene van wie het is dat goed vindt: `mag` zegt dat per bron. */
  schrijf?: Schrijver & { mag: (bron: string) => boolean };
  /** Mag iemand deze bron nu gebruiken? Zo niet, dan is er even niets van te zien. */
  mag?: (userId: number, bron: string) => boolean;
  /** Zo lang zit er tussen twee keer kijken (ms). Zonder dit: tien minuten. */
  elke?: (token: string | null) => number;
}
/** Iets veranderen waar het staat. Met `in` bedoelen we het nummer van de map. */
export interface Schrijver {
  map: (k: Koppeling, waar: string, naam: string) => Promise<void>;
  /** Een nieuw bestand. Nooit over iets heen: staat er al iets met die naam, dan is het een fout met 412. */
  bestand: (k: Koppeling, waar: string, naam: string, inhoud: Readable, gewijzigd?: number) => Promise<void>;
  zet: (k: Koppeling, id: string, map: boolean, waar: string, naam: string) => Promise<void>;
  weg: (k: Koppeling, id: string, map: boolean) => Promise<void>;
}
/** Onder deze dienst staan alle diensten van het scherm "Andere opslag bijhouden" samen. */
export const OPSLAG = "opslag-server";
const lezers = new Map<string, Lezer>();
export const registreerLezer = (dienst: string, l: Lezer) => { lezers.set(dienst, l); };
export const lezer = (dienst: string) => lezers.get(dienst);
export const alleLezers = () => [...lezers.keys()];
/** Alle manieren om deze dienst te koppelen. */
export const familie = (dienst: string) => { const top = lezers.get(dienst)?.bij ?? dienst; return alleLezers().filter((d) => (lezers.get(d)!.bij ?? d) === top); };

/** Wie hier iets mee doet na het aanmelden. Gezet door index.ts. */
export const bijAanmelden = { klaar: (_userId: number, _id: string): void => {} };

/** De dienst is druk of even niet bereikbaar: later verder, dit ligt niet aan het bestand. */
export class Later extends Error { statusCode = 502; constructor(public seconden: number, wie: string) { super(`${wie} is nu niet bereikbaar. We proberen het vanzelf opnieuw.`); } }
/** Bestaat daar niet (meer). */
export class DaarWeg extends Error { statusCode = 404; constructor() { super("Dit staat daar niet meer."); } }
/** De plek waar we gebleven waren geldt niet meer: de lijst opnieuw lezen. */
export class Verlopen extends Error {}

/** Het hele bestand, of het stuk waar we om vroegen. 416 = zo groot is het bestand niet. */
export const gelukt = (status: number, bereik?: string) => status === 200 || (!!bereik && (status === 206 || status === 416));
/** Wat we meesturen voor een stuk. Zonder inpakken onderweg, want dan klopt de telling niet. */
export const stukKop = (bereik?: string): Record<string, string> => (bereik ? { Range: bereik, "Accept-Encoding": "identity" } : {});

/** Geen verbinding is niet de schuld van een bestand. Een aanmelding die niet meer geldt gaat wel door als fout. */
export const netwerk = (e: unknown, wie: string) => ((e as { pakket?: number }).pakket === 401 || (e as { statusCode?: number }).statusCode === 503 ? e : (e as { statusCode?: number }).statusCode ? new Later(300, wie) : e);
/** Zo lang wachten we als de dienst daarom vraagt: minstens een halve minuut, hooguit een uur. */
export const wachttijd = (kop: Record<string, string>) => Math.min(3600, Math.max(30, Number(kop["retry-after"]) || 300));
/** De tekst van een foutmelding, zonder meer te lezen dan nodig. */
export async function leesFout(inhoud: Readable): Promise<string> { let tekst = ""; for await (const s of inhoud) { tekst += String(s); if (tekst.length > 64_000) break; } return tekst; }
