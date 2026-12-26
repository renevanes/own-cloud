/**
 * De foto van een contact staat op de kaart zelf (PHOTO in de vCard). Zo gaat hij vanzelf mee naar een telefoon of programma dat via CardDAV
 * meekijkt, bij delen, samenvoegen en exporteren. Een kaart die alleen naar een foto op internet verwijst halen we niet op: dat verraadt
 * de maker van de kaart wie er kijkt.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { contactAccessSql } from "./boeken.js";
import { maakKaart, regelsVan } from "./kaart.js";

/** Zoveel tekens base64 mag een foto zijn (ruim 140 kB beeld); het scherm maakt hem zelf veel kleiner. */
export const MAX_FOTO = 190_000;
/** Aan het begin van de base64 te zien, dus zonder de hele foto te lezen. Een SVG doet niet mee: daar kan een script in zitten. */
const SOORT: [string, string][] = [["/9j/", "image/jpeg"], ["iVBORw0KGgo", "image/png"], ["R0lGOD", "image/gif"], ["UklGR", "image/webp"]];
const soortVan = (b64: string) => SOORT.find(([begin]) => b64.startsWith(begin))?.[1] ?? null;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** De foto als base64, uit versie 3 (ENCODING=b) of 4 (data:…;base64,…) van de kaart. */
function beeldVan(kaart: string): string | null {
  if (!/PHOTO[;:]/i.test(kaart)) return null;
  for (const r of regelsVan(kaart)) {
    if (r.naam !== "PHOTO") continue;
    const w = r.waarde.replace(/\\([,;:])/g, "$1").replace(/^data:[^,]*;base64,/i, "").replace(/\s+/g, "");
    if (soortVan(w)) return w;
  }
  return null;
}
export const heeftFoto = (kaart: string) => beeldVan(kaart) !== null;
export function fotoVan(kaart: string): { soort: string; data: Buffer } | null {
  const b = beeldVan(kaart);
  return b && BASE64.test(b) ? { soort: soortVan(b)!, data: Buffer.from(b, "base64") } : null;
}

/** Zet deze foto (base64) op de kaart, of haal hem met null weg. Zonder foto (undefined) blijft de kaart zoals hij is. */
export function metFoto(kaart: string, foto: string | null | undefined): string {
  if (foto === undefined) return kaart;
  const soort = foto === null ? null : soortVan(foto);
  if (foto !== null && (!soort || !BASE64.test(foto) || foto.length > MAX_FOTO)) throw Object.assign(new Error("Deze foto kan ik niet gebruiken. Kies een kleinere jpg of png."), { statusCode: 400 });
  const alle = regelsVan(kaart), v4 = alle.some((r) => r.naam === "VERSION" && r.waarde.trim() === "4.0"), regels: { rauw: string }[] = alle.filter((r) => r.naam !== "PHOTO");
  if (foto) regels.splice(-1, 0, { rauw: v4 ? `PHOTO:data:${soort};base64,${foto}` : `PHOTO;ENCODING=b;TYPE=${soort!.slice(6).toUpperCase()}:${foto}` });
  return maakKaart(regels);
}

/** Bij inlezen uit een bestand: een kleine foto mag mee; een grote, of een verwijzing naar internet, gaat eraf. */
export function zonderGroteFoto(kaart: string): string {
  const b = beeldVan(kaart);
  return b && b.length <= MAX_FOTO && BASE64.test(b) ? kaart : kaart.replace(/^(?:[^:;.\r\n]+\.)?PHOTO[;:].*\r?\n/gim, "");
}

export function contactFotoRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<{ Params: { id: string } }>("/api/contacts/:id/foto", async (req, reply) => {
    const me = uid(req), kaart = db.prepare(`SELECT vcard FROM contacts c WHERE id=? AND ${contactAccessSql("c")}`).pluck().get(req.params.id, me, me) as string | undefined, f = kaart && fotoVan(kaart);
    if (!f) return reply.code(404).send({ error: "Niet gevonden" });
    // Het scherm zet de versie van het contact in het adres, dus een nieuwe foto heeft een nieuw adres.
    return reply.header("Cache-Control", "private, max-age=86400").type(f.soort).send(f.data);
  });
}
