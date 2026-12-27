/**
 * Wat het gewone delen (src/sharing.ts) van andere clouds moet weten. routes.ts vult het in; dit bestand haalt zelf niets op, want bijna alles
 * heeft het gewone delen nodig.
 */
import type { FastifyRequest } from "fastify";
import type { SharedKind } from "../delen/toegang.js";
import type { Mens } from "./schaduw.js";

export interface Haak {
  /** Mag deze persoon met andere clouds delen? */
  mag(userId: number): boolean;
  /** Waarom dit nu niet met deze kennis gedeeld kan worden, of null. */
  mis(m: Mens, me: number, kind: SharedKind): string | null;
  /** Openstaande uitnodigingen uit andere clouds, in de vorm van /api/sharing. */
  uitnodigingen(me: number): { id: string; kind: SharedKind; name: string; owner: string; role: string }[];
  /** Hoeveel mappen en bestanden uit andere clouds deze persoon heeft, met wat er nog openstaat. */
  mappen(me: number): number;
  /** Ja of nee tegen zo'n uitnodiging; false als hij er niet meer is. */
  antwoord(req: FastifyRequest, me: number, id: string, ja: boolean): boolean;
  /** Iemand hier stopt met een map, bestand of album uit een andere cloud; false als dat er niet is. */
  stop(me: number, id: string): boolean;
  /** Er is net iets gedeeld, aangenomen of gestopt met deze schaduw. */
  na(schaduw: number): void;
}
export const clouds: Haak = { mag: () => false, mis: () => "Dit kan nu niet", uitnodigingen: () => [], mappen: () => 0, antwoord: () => false, stop: () => false, na: () => {} };
