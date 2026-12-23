/** In welke taal een klant de Dienst gebruikt. */
import type { FastifyRequest } from "fastify";
import { isTaal, taalVan } from "../taal/index.js";
import type { CustomerRow, Db } from "./db.js";

/**
 * De app en de console geven hun taal mee in X-Taal; een browser in Accept-Language. De antwoorden aan de app en de console
 * blijven Nederlands (die vertalen zelf, en herkennen er sommige aan de tekst), dus X-Taal telt alleen voor mails en facturen.
 */
export const taalKlant = (req: FastifyRequest): string => { const t = req.headers["x-taal"]; return isTaal(t) ? t : taalVan(req); };

/** Onthoudt de taal van een klant, voor de mails die later komen. Zonder taal in het verzoek blijft hij zoals hij was. */
export function onthoudTaal(db: Db, klant: CustomerRow, req: FastifyRequest): CustomerRow {
  if (!req.headers["x-taal"] && !/[a-z]/i.test(req.headers["accept-language"] ?? "")) return klant;
  const taal = taalKlant(req);
  if (klant.taal === taal) return klant;
  db.prepare("UPDATE customers SET taal = ? WHERE id = ?").run(taal, klant.id);
  return { ...klant, taal };
}

/** Antwoorden zonder tekst die een aanbieder zelf schrijft en weer opslaat (huisstijl, bundels, voorwaarden). */
export const EIGEN_ROUTES = /^\/v1\/(?:orders(?:\/[^/]+(?:\/billing)?)?|announcements|admin\/(?:orders\/[^/]+|overview|placement|lijst|adressendienst|health|staff|announcements|operations))$/;
