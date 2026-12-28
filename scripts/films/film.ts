/** Hoe een filmpje eruitziet (scripts/films/film/<naam>.ts). Eén bestand is één filmpje; het staat daarna vanzelf bij de goede hulppagina op de site. */
import type { Locator, Page } from "@playwright/test";

export type Tekst = { nl: string; en: string };
export type Taal = keyof Tekst;

/** De cloud vullen voordat de opname begint. Alles is verzonnen. */
export interface Klaarzet {
  taal: Taal;
  /** De tekst in de taal van het filmpje. */
  t: (nl: string, en: string) => string;
  /** Een vraag aan de cloud, als de eigenaar. */
  doe: <T = any>(method: string, pad: string, inhoud?: object) => Promise<T>;
  /** Een mail in de inbox, zoveel minuten geleden. */
  mail: (m: { van: string; adres: string; onderwerp: string; tekst: string; geleden: number; kop?: string }) => Promise<{ id: string }>;
  /** Een bestand in Bestanden, in een map die zo nodig gemaakt wordt. */
  bestand: (naam: string, inhoud: Uint8Array | string, map?: number) => Promise<number>;
  /** Inloggen vanaf een ander toestel (de naam waarmee een browser zich meldt). */
  toestel: (browser: string) => Promise<unknown>;
  /** Instellingen die anders pas na een tijdje of met een vinkje ontstaan. */
  stand: (s: Record<string, string>) => Promise<unknown>;
}
/** Wat je in beeld doet. Na elke stap wacht de opname tot het scherm stilstaat. */
export interface Opname {
  page: Page; taal: Taal; t: (nl: string, en: string) => string;
  /** Aanwijzen en tikken. */
  tik: (op: Locator) => Promise<void>;
  /** Alleen aanwijzen, zonder te tikken: voor een knop die buiten de app iets opent. */
  wijs: (op: Locator) => Promise<void>;
  /** Letter voor letter typen in een veld. */
  typ: (veld: Locator, tekst: string) => Promise<void>;
  /** Met je vinger opzij: `ver` is hoeveel punten, naar links is min. */
  veeg: (op: Locator, ver: number) => Promise<void>;
  /** Naar beneden schuiven tot dit in beeld is. */
  schuif: (naar: Locator) => Promise<void>;
  /** Hoe het er nu uitziet, minstens zoveel seconden. */
  kijk: (seconden?: number) => Promise<void>;
  /** Wachten tot de zwarte balk met "Ongedaan maken" weg is; dat is niet te zien. */
  rust: () => Promise<void>;
  /** Naar een scherm zonder het te laten zien. */
  naar: (hash: string) => Promise<void>;
}
export interface Stap extends Tekst { doe?: (o: Opname) => Promise<unknown> }
export interface Film {
  /** De hulppagina waar het bij hoort (site/hulp.js); op één pagina kunnen er meer staan. */
  pagina: string; titel: Tekst;
  klaar?: (k: Klaarzet) => Promise<unknown>;
  /** Wat er gebeurt vóór het eerste beeld. */
  begin: (o: Opname) => Promise<unknown>;
  /** Elke stap is één zin: die hoor je, en die staat boven het beeld en naast het filmpje. */
  stappen: Stap[];
  /** De stap (vanaf 0) waarvan het laatste beeld op de knop van het filmpje staat. */
  plaatje: number;
}
export const film = (f: Film) => f;
