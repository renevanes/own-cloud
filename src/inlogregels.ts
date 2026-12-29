/**
 * Waar inloggen en delen rekening mee houden, zonder te weten hoe dat bepaald wordt: de eisen van de cloud (src/security/eisen.ts),
 * gasten van buiten (src/gasten/index.ts), toestellen (src/toestellen/index.ts) en rechten (src/rechten/poort.ts) vullen het in. Dit bestand haalt zelf niets op, zodat het overal veilig te gebruiken is.
 */
import type { FastifyReply, FastifyRequest } from "fastify";

export const SESSION_DAYS = 30;
/** "Eigen Cloud-app op samsung SM-S911B": zo noemt de app zich als hij zelf inlogt (CloudLogin.java). In een pagina van de app staat het achter de naam van de browser, tussen haakjes. */
export function appNaam(ua: string): string | undefined {
  const naam = "Eigen Cloud-app op ", van = ua.startsWith(naam) ? 0 : ua.endsWith(")") ? ua.indexOf(`(${naam}`) + 1 : 0; // zonder zoekpatroon: dit komt van buiten en kan lang zijn
  if (!van && !ua.startsWith(naam)) return undefined;
  const uit = van ? ua.slice(van, -1) : ua;
  return uit.length > naam.length ? uit : undefined;
}
export interface Eisen {
  /** Hoeveel dagen iemand ingelogd blijft. */
  dagen(id: number): number;
  /** Hier nog niet bij, omdat de verplichte tweede inlogstap te lang ontbreekt. */
  dicht(id: number, method: string, url: string): boolean;
  nodig(id: number): boolean;
  /** Tot wanneer heeft iemand die de tweede stap mist nog de tijd? */
  wacht(id: number): { tot: number; nu: boolean } | null;
}
export interface Gastregels {
  is(id: number): boolean;
  verlopen(id: number): boolean;
  mag(req: FastifyRequest): boolean;
  magUitnodigen(id: number): boolean;
  wie(id: number): { gast?: { email: string; tot: number | null }; gasten?: true };
}
/** Een sessie, herkend aan een token met een goede handtekening. Hij kan verlopen of ingetrokken zijn. */
export interface Sessie { id: string; user: number }
/** Wie sloot dit toestel af, en wanneer. Leeg = het is niet afgesloten. */
export interface Afgesloten { afgesloten?: { door: string; op: number } }
export interface Toestelregels {
  /** Deze geldige sessie hoort bij het toestel dat dit vraagt. */
  koppel(req: FastifyRequest, reply: FastifyReply, sessie: Sessie | null): void;
  stand(req: FastifyRequest, sessie: Sessie | null): Afgesloten;
  /** De app logt vanzelf weer in met het wachtwoord dat hij bewaarde. Mag dat op dit toestel nog? */
  zelfInloggen(req: FastifyRequest, user: number): Afgesloten;
  uitgelogd(sessie: Sessie | null): void;
}
export interface Rechtregels {
  /** De app waar dit verzoek bij hoort en die deze persoon niet mag gebruiken ("mail"). */
  dicht(id: number, method: string, route: string): string | null;
  /** Wat iemand nog mag van wat een app-wachtwoord kan. `eigen`: het gaat om een ander programma, niet om de app zelf. */
  programma(id: number, scopes: string[], eigen?: boolean): string[];
}
export const regels: { eisen: Eisen; gasten: Gastregels; toestellen: Toestelregels; rechten: Rechtregels } = {
  eisen: { dagen: () => SESSION_DAYS, dicht: () => false, nodig: () => false, wacht: () => null },
  gasten: { is: () => false, verlopen: () => false, mag: () => false, magUitnodigen: () => false, wie: () => ({}) },
  toestellen: { koppel: () => {}, stand: () => ({}), zelfInloggen: () => ({}), uitgelogd: () => {} },
  rechten: { dicht: () => null, programma: (_id, scopes) => scopes },
};
/** Wat je met een gast kunt delen. Een notitie of adresboek niet: daar heeft het gastscherm geen plek voor. */
export const VOOR_GASTEN = ["file", "tasklist", "calendar", "album"];
