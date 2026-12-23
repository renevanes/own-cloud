/** De taal van een gebruiker, ook als hij er zelf niet bij is: voor meldingen en berichten die de cloud stuurt. */
import type { FastifyRequest } from "fastify";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";
import { BASIS, isTaal, taalVan } from "./index.js";

/** Wat iemand zelf koos: een taal, "auto" (de taal van elk toestel) of null (nog nooit gekozen). */
export const taalKeuze = (userId: number): string | null => { const t = getSetting(`taal_${userId}`); return t === "auto" || isTaal(t) ? t : null; };
export const zetTaal = (userId: number, taal: string) => setSetting(`taal_${userId}`, taal);

/** Onthoudt in welke taal iemand zijn cloud nu bekijkt; zonder eigen keuze gebruiken we die voor meldingen. */
export function taalGezien(userId: number, req: FastifyRequest) {
  if (!req.headers["accept-language"] || !runtime.isLeader()) return; // de app haalt soms iets op zonder taal
  const taal = taalVan(req);
  if ((getSetting(`taal_gezien_${userId}`) ?? BASIS) !== taal) setSetting(`taal_gezien_${userId}`, taal);
}
export function taalVoor(userId: number): string {
  const keuze = taalKeuze(userId), t = isTaal(keuze) ? keuze : getSetting(`taal_gezien_${userId}`);
  return isTaal(t) ? t : BASIS;
}
