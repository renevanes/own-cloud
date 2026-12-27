/**
 * Wat een dienst moet kunnen om agenda's, contacten en taken bij te houden (index.ts doet de rest). Elke dienst heeft een eigen bestand:
 * google.ts, en dav.ts voor iCloud, Nextcloud en alles wat CalDAV en CardDAV kent. Een lezer kan alleen lezen: bij de dienst verandert niets.
 */
import type { Details } from "../contacten/kaart.js";
import type { Koppeling } from "../koppelingen/basis.js";

export type Soort = "agenda" | "taken" | "contacten";
/** Een agenda, takenlijst of adresboek bij de dienst. */
export interface Plek {
  soort: Soort; /** Hoe de dienst het noemt; blijft gelijk. */ extern: string; /** Waar het te lezen is, als dat kan veranderen. */ adres?: string; naam: string; kleur?: string;
  /** Van iemand anders, die hem daar met je deelt. */ vanAnder?: boolean; /** Staat vast aangevinkt. */ voorstel?: boolean;
  /** De gewone takenlijst van dat account: komt hier in Mijn taken, net als bij het importeren. */ gewoon?: boolean;
}
export interface TaakDaar { titel: string; notitie: string; /** JJJJ-MM-DD */ datum: string | null; klaar: number | null }
export interface ContactDaar { naam: string; details: Partial<Details>; /** base64 */ foto?: string }
/** Eén afspraak met al zijn herhalingen (ics), één taak of één contact. Zonder inhoud: het is iets anders, of het was niet te lezen (`mis`). */
export interface Stuk { id: string; versie: string; ics?: string; taak?: TaakDaar; contact?: ContactDaar; mis?: boolean }
/** Wat er nu staat: van alles het nummer en de versie. `haal` geeft de inhoud van wat wij nog niet kennen, in stapels. */
export interface Stand { /** Hiermee vragen we straks of er iets veranderde. */ merk: string | null; alles: Map<string, string>; haal: (ids: string[]) => AsyncIterable<Stuk[]> }
export interface Lezer {
  /** Zo heet het in een zin: "Google". */
  naam: string;
  plekken: (k: Koppeling) => Promise<Plek[]>;
  /** null: niets veranderd sinds `merk`. */
  lees: (k: Koppeling, p: { soort: Soort; extern: string; adres: string | null }, merk: string | null) => Promise<Stand | null>;
  /** De naam van dit account bij contacten; gelijk aan die van een telefoon met hetzelfde account, dan komt er niets dubbel. */
  rekening?: (k: Koppeling) => string;
  /** De bron stuurt zelf wat er veranderde (telefoon.ts): wij gaan er niet langs. */
  stuurt?: boolean;
  /** Ook alvast voor iemand die zijn uitnodiging nog niet gebruikte. */
  vooraf?: boolean;
  /** Overnemen als wij er niet zelf langs kunnen voor de herinneringen. */
  neemOver?: (plek: number) => void;
}
const lezers = new Map<string, Lezer>();
export const registreerLezer = (dienst: string, l: Lezer) => { lezers.set(dienst, l); };
export const lezer = (dienst: string) => lezers.get(dienst);
export const alleLezers = () => [...lezers.keys()];

/** Na het inloggen bij de dienst zelf (google.ts, microsoft.ts). Gezet door index.ts. */
export const bijToegang = { klaar: (_userId: number, _id: string): void => {} };
