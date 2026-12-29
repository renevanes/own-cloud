/** Wat elke koppeling gemeen heeft: de soorten diensten, de gegevens en hoe die op slot gaan. */
import crypto from "node:crypto";
import { config } from "../config.js";
import { sealJson, openJson } from "../cluster/crypto.js";
import type { Reactie } from "../veiligophalen.js";
import type { Readable } from "node:stream";
import { db } from "../db.js";
import { meld } from "../meldingen/index.js";
import type { App } from "./apps.js";

export const SOORTEN = ["boekhouden", "betalen", "videobellen", "bestanden", "agenda", "ai"] as const;
export type Soort = (typeof SOORTEN)[number];
export type Velden = Record<string, string>;
/** Iets wat iemand invult. `geheim` komt nooit terug op het scherm; `adres` moet een https-adres zijn. */
export interface Veld { id: string; naam: string; uitleg?: string; voorbeeld?: string; geheim?: boolean; adres?: boolean; optioneel?: boolean }
export interface Dienst {
  id: string; soort: Soort; naam: string; uitleg: string;
  /** Zo heet hij in een zin, als dat anders is: "De server is nu niet bereikbaar". */
  zin?: string;
  /** Waar iemand een sleutel maakt of een account opent. */
  site?: string;
  /** Wat iemand daar moet doen, stap voor stap. */
  stappen?: string[];
  velden: Veld[];
  /** Waar `haal` naartoe mag: "moneybird.com", of "*.voorbeeld.nl" voor alles daaronder. Een functie als iemand zelf het adres invult. */
  hosts?: string[] | ((v: Velden) => string[]);
  /** Wat er in de kop van elk verzoek gaat, zoals de sleutel. */
  kop?: (v: Velden) => Record<string, string>;
  /** Iemand logt bij de dienst zelf in (aanmelden.ts). De velden heten dan `id` en `geheim`; in `kop` staat de toegang in `_toegang`. */
  oauth?: () => { aanmelden: string; token: string; /** Waar we de toegang weer intrekken als iemand ontkoppelt (intrekken.ts). */ intrekken?: string; /** Waar je met een korte code inlogt (inloggen.ts). Zonder dit laat de dienst zelf een code zien. Alleen samen met `app`. */ apparaat?: string; /** Wat er verder in het adres van het aanmelden moet, zoals wat je wilt mogen. */ extra?: Record<string, string>; /** Wat we van het antwoord nog meer onthouden, met een _ ervoor. */ onthoud?: (antwoord: { scope?: string; id_token?: string }) => Velden };
  /** Kan ook met de aanmelding van je aanbieder, als die er een heeft: dan log je alleen in (viadienst.ts). */
  knop?: boolean;
  /** Eigen Cloud is hier zelf als app aangemeld (apps.ts): iemand logt alleen in (inloggen.ts). */
  app?: App;
  /** Iemand vult alleen `velden` in en logt dan in bij de dienst zelf, die ons een wachtwoord geeft (inloggen.ts). `weg` trekt dat weer in. */
  inloggen?: { velden: string[]; begin: (v: Velden) => Promise<Wachtend>; weg: (v: Velden) => Promise<void> };
  /** Haalt zelf een toegang op met wat er is ingevuld (gdrive/gedeeld.ts), en zet die in `_toegang`. */
  toegang?: (id: string, v: Velden) => Promise<void>;
  /** Zo'n koppeling maak je op een eigen scherm, niet bij Koppelingen. */
  elders?: boolean;
  /** De eigenaar legt deze koppeling voor iemand aan. Dan maakt het niet uit of die zelf diensten mag koppelen (src/rechten/doen.ts). */
  doorEigenaar?: boolean;
  /** Hoort bij een ander onderdeel, dat hem maakt en weghaalt: nergens bij Koppelingen te zien. */
  verborgen?: boolean;
  /** Diensten met dezelfde familie gebruiken dezelfde app: wie er al een koppelde, hoeft voor de volgende alleen nog toestemming te geven. */
  familie?: string;
  /** Koppelen kan pas als alle servers dit kennen (cluster/updates.ts). */
  functie?: string;
  /** Alleen voor wie hem maakt: dan kan de eigenaar hem niet met iedereen in de cloud delen. */
  alleenJij?: boolean;
  /** 403 betekent hier dat je één ding niet mag zien; het wachtwoord is dan nog goed. */
  deels?: boolean;
  /** De dienst neemt de toegang niet aan, en dat ligt niet aan wie deze koppeling heeft (bedrijfover/toegang.ts). Zonder dit krijgt die er bericht van. */
  geweigerd?: (v: Velden, id: string) => void;
  /** Na het aanmelden, als alles klopt. */
  klaar?: (userId: number, id: string) => void;
  /** Klopt het wat er is ingevuld? Gooi een fout in gewone taal als het niet klopt. De tekst die terugkomt wordt de naam. */
  test?: (k: Koppeling) => Promise<string | void>;
  /** Videobellen: het adres voor een nieuwe vergadering. */
  vergaderlink?: (v: Velden) => string;
  /** Betalen: een link voor één factuur. */
  betalen?: Betalen;
  /** AI: laat een model een tekst schrijven. Alleen waar iemand het zelf koos en vooraf ziet wat erheen gaat (src/compliance/ai.ts). */
  schrijf?: (k: Koppeling, berichten: { role: "system" | "user" | "assistant"; content: string }[], max: number) => Promise<string>;
  /** Wat de lijst met leveranciers over dit bedrijf moet weten, met de bron (src/compliance/leveranciers.ts). */
  weetjes?: { tekst: string; bron?: string }[];
}
/** Iemand logt ergens anders in, en wij vragen steeds of het gelukt is. `elke` in seconden. */
export interface Wachtend { adres: string; code?: string; elke: number; tot: number; kijk: () => Promise<Velden | "langzamer" | null> }
export interface Betalen {
  /** `bedrag` in eurocenten. `eens` blijft gelijk zolang we geen antwoord kregen: zo maakt een herhaling geen tweede link. */
  maak: (k: Koppeling, b: { bedrag: number; nummer: string; tekst: string; eens: string }) => Promise<{ extern: string | null; adres: string }>;
  /** Wanneer en hoeveel er betaald is, of null. Zonder `stand` weten we het niet. */
  stand?: (k: Koppeling, extern: string) => Promise<{ dag: string; bedrag: number } | null>;
  /** Daarna kan er niet meer met deze link betaald worden. */
  stop?: (k: Koppeling, extern: string) => Promise<void>;
}
export const diensten = new Map<string, Dienst>();
export function registreerKoppeling(d: Dienst) {
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(d.id)) throw new Error(`Ongeldige dienst: ${d.id}`);
  if (diensten.has(d.id)) throw new Error(`Dienst bestaat al: ${d.id}`);
  diensten.set(d.id, d);
}
export const alleDiensten = () => [...diensten.values()];
export const dienst = (id: string) => diensten.get(id);
export const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
export interface Rij { id: string; user_id: number; dienst: string; naam: string; velden: string; gedeeld: number; gemaakt: number; gelukt: number | null; fout: string | null }
export const sleutel = () => crypto.createHash("sha256").update(`koppelingen:${config.sessionSecret}`).digest();
export const dicht = (id: string, v: Velden) => sealJson(sleutel(), v, `koppeling:${id}`).toString("base64");
export const veldenVan = (r: Pick<Rij, "id" | "velden">): Velden => openJson<Velden>(sleutel(), Buffer.from(r.velden, "base64"), `koppeling:${r.id}`);
export interface Opties { methode?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "REPORT" | "MKCOL" | "MOVE"; json?: unknown; formulier?: Record<string, string>; inhoud?: string | Uint8Array; kop?: Record<string, string>; max?: number; tijd?: number }
export interface Uitkomst extends Reactie { ok: boolean; tekst: string; json: <T = unknown>() => T }
export interface Inhoud { status: number; kop: Record<string, string>; inhoud: Readable }
export interface Koppeling { id: string; dienst: Dienst; velden: Velden; haal: (url: string, o?: Opties) => Promise<Uitkomst>;
  /** De inhoud van een groot bestand, als stroom. Lees hem uit of sluit hem af. */
  stroom: (url: string, kop?: Record<string, string>) => Promise<Inhoud>;
  /** Een bestand daarheen brengen (PUT), terwijl het hier nog binnenkomt. */
  breng: (url: string, inhoud: Readable, kop?: Record<string, string>) => Promise<{ status: number }> }
const NIET_MEER = "De sleutel wordt niet meer aangenomen. Maak een nieuwe en vul die hier in.";
export const OPNIEUW = "De aanmelding geldt niet meer. Meld je opnieuw aan.";
/** Is dit een koppeling waarvoor iemand bij de dienst zelf inlogde? Dan typt niemand een sleutel over. */
export const logtIn = (d: Dienst, v: Velden) => !!d.oauth || v._via === "inloggen";
/** De eerste keer dat het niet meer werkt, hoort de eigenaar ervan het. */
export function afgewezen(r: Rij, d: Dienst) {
  const nieuw = db.prepare("UPDATE koppelingen SET fout = ? WHERE id = ? AND fout IS NULL").run(d.verborgen ? "Dit wordt niet meer met je gedeeld" : logtIn(d, veldenVan(r)) ? OPNIEUW : NIET_MEER, r.id).changes;
  if (nieuw && !d.verborgen) meld(r.user_id, "cloud.koppeling", { titel: "Een koppeling werkt niet meer", tekst: r.naam, link: "instellingen/koppelingen", sleutel: `koppeling:${r.id}:${r.gelukt ?? r.gemaakt}` });
}
