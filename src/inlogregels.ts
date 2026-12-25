/**
 * Waar inloggen en delen rekening mee houden, zonder te weten hoe dat bepaald wordt: de eisen van de cloud (src/security/eisen.ts) en
 * gasten van buiten (src/gasten/index.ts) vullen het in. Dit bestand haalt zelf niets op, zodat het overal veilig te gebruiken is.
 */
import type { FastifyRequest } from "fastify";

export const SESSION_DAYS = 30;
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
export const regels: { eisen: Eisen; gasten: Gastregels } = {
  eisen: { dagen: () => SESSION_DAYS, dicht: () => false, nodig: () => false, wacht: () => null },
  gasten: { is: () => false, verlopen: () => false, mag: () => false, magUitnodigen: () => false, wie: () => ({}) },
};
/** Wat je met een gast kunt delen. Een notitie of adresboek niet: daar heeft het gastscherm geen plek voor. */
export const VOOR_GASTEN = ["file", "tasklist", "calendar", "album"];
