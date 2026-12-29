/**
 * De vragen van de schermen, los van waar de console draait. Op de computer hangen ze aan Fastify (server.ts), in de app aan een kleine
 * verdeler (telefoon.ts). Een nieuw scherm schrijf je dus één keer: een functie `(s, k) => void` in deze map, in de lijst van index.ts.
 */
import type { Kit } from "../extras.js";
import type { DnsOffer, ServerOffer, StoreOffer } from "../catalog.js";
import type { AdminConfig } from "../vault.js";

export interface Antwoord { code(n: number): Antwoord; send(body: unknown): unknown }
interface Vorm { Body?: unknown; Params?: unknown; Querystring?: unknown }
type Pak<T, K extends string> = T extends Record<K, infer X> ? X : Record<string, never>;
export interface Verzoek<T extends Vorm = Vorm> { body: Pak<T, "Body">; params: Pak<T, "Params">; query: Pak<T, "Querystring"> }
type Route = <T extends Vorm = Vorm>(pad: string, doe: (req: Verzoek<T>, reply: Antwoord) => unknown) => unknown;
export interface Routes { get: Route; post: Route; put: Route; delete: Route }

/** Bij welke aanbieders je terechtkunt. */
export interface Aanbod { storeOffers(): StoreOffer[]; serverOffers(): ServerOffer[]; dnsOffers(): DnsOffer[] }

/** De open kluis en wat daarbij hoort. */
export interface Kluis extends Aanbod {
  cfg(): AdminConfig;
  /** De kluis zoals hij nu is, voor werk dat klaar is lang nadat de vraag beantwoord werd: met wat andere schermen intussen veranderden. */
  nu(): AdminConfig;
  /** Bewaren; daarna ook de herstelkopie en het draaiende cluster bijwerken. */
  save(): void;
  /** Alleen de kluis; niets naar de opslag of de cloud sturen (tijdens starten en overstappen). */
  bewaar(): void;
  appUrl(c: AdminConfig): string | null;
  /** Alleen in tests met een cloud op deze computer: de map waar opslag en servers in komen. */
  testmap?: string;
  /** Alleen in tests: het pakket van een Dienst op deze computer laten draaien. */
  pakket?(kit: Kit, orderId: string): Kit;
  /** De kluis weggooien (opnieuw beginnen). */
  wis(): void;
}
