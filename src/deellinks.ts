/**
 * Alles wat je met een link deelt, op één plek: bestanden, albums, mappen waar anderen iets in kunnen zetten, en je boekingspagina's.
 * De links zelf bewaren we niet (alleen de hash), dus die staan hier niet; intrekken gaat via het onderdeel waar de link bij hoort.
 */
import type { FastifyInstance } from "fastify";
import { dagHier } from "./dag.js";
import { db } from "./db.js";
import { requireAuth, uid } from "./auth.js";
import { OWNER_ID } from "./users.js";
import { linksVan } from "./bestanden/linkslot.js";

export interface Deellink { soort: "bestand" | "album" | "ontvangen" | "boeken" | "offerte" | "uren" | "vragen" | "klant" | "bestellen" | "melden" | "tekenen" | "geheim"; naam: string; tot: number | null; aantal: number; slot: boolean; weg: string }

export function mijnDeellinks(me: number, nu = Date.now()): Deellink[] {
  type Rij = { id: string; van: number; naam: string; tot: number; aantal: number; slot: number };
  const links = (soort: Deellink["soort"], sql: string, weg: (r: Rij) => string) => (db.prepare(sql).all(me, nu) as Rij[]).map((r) => ({ soort, naam: r.naam, tot: r.tot, aantal: r.aantal, slot: !!r.slot, weg: weg(r) }));
  return [
    ...links("bestand", "SELECT l.id, l.file_id AS van, f.name AS naam, l.expires AS tot, l.opened AS aantal, l.password_hash IS NOT NULL AS slot FROM file_links l JOIN files f ON f.id=l.file_id WHERE l.user_id=? AND l.expires>? AND f.deleted_at IS NULL ORDER BY l.expires",
      (r) => `/api/bestanden/${r.van}/links/${r.id}`),
    ...links("album", "SELECT l.id, l.album_id AS van, a.name AS naam, l.expires AS tot, l.opened AS aantal, l.password_hash IS NOT NULL AS slot FROM album_links l JOIN albums a ON a.id=l.album_id WHERE l.user_id=? AND l.expires>? ORDER BY l.expires",
      (r) => `/api/albums/${r.van}/links/${r.id}`),
    ...links("ontvangen", "SELECT l.id, l.file_id AS van, f.name AS naam, l.expires AS tot, l.aantal, 0 AS slot FROM ontvang_links l JOIN files f ON f.id=l.file_id WHERE l.user_id=? AND l.expires>? AND f.deleted_at IS NULL ORDER BY l.expires",
      (r) => `/api/bestanden/${r.van}/ontvangen/${r.id}`),
    ...(db.prepare("SELECT p.id, p.titel, (SELECT COUNT(*) FROM boekingen b WHERE b.pagina_id=p.id AND b.afgezegd IS NULL AND b.eind>?) AS aantal FROM boekingspaginas p WHERE p.user_id=? AND p.aan=1 ORDER BY p.gemaakt").all(nu, me) as { id: string; titel: string; aantal: number }[])
      .map((p) => ({ soort: "boeken" as const, naam: p.titel, tot: null, aantal: p.aantal, slot: false, weg: `/api/boeken/${p.id}` })),
    ...(db.prepare("SELECT f.id, f.titel, (SELECT COUNT(*) FROM bestellingen b WHERE b.formulier_id=f.id AND b.status!='verdacht') AS aantal FROM bestelformulieren f WHERE f.user_id=? AND f.aan=1 ORDER BY f.gemaakt").all(me) as { id: string; titel: string; aantal: number }[])
      .map((f) => ({ soort: "bestellen" as const, naam: f.titel, tot: null, aantal: f.aantal, slot: false, weg: `/api/bestelformulieren/${f.id}` })),
    // Het formulier van een loket (src/tickets/buiten.ts) hoort bij de cloud, en staat dus bij de eigenaar.
    ...(me !== OWNER_ID ? [] : db.prepare("SELECT l.id, l.naam, (SELECT COUNT(*) FROM tickets t JOIN ticket_buiten x ON x.ticket_id=t.id WHERE t.loket=l.id AND x.via IN ('link','klant')) AS aantal FROM ticket_loket_buiten b JOIN ticket_loketten l ON l.id=b.loket WHERE l.weg=0 AND (b.link=1 OR b.klantpagina=1) ORDER BY l.id").all() as { id: number; naam: string; aantal: number }[])
      .map((l) => ({ soort: "melden" as const, naam: l.naam, tot: null, aantal: l.aantal, slot: false, weg: `/api/toegang/melden/${l.id}` })),
    ...(db.prepare("SELECT id, nummer, geldig_tot FROM offertes WHERE user_id=? AND status='open' AND token IS NOT NULL AND geldig_tot>=? ORDER BY geldig_tot").all(me, dagHier(nu)) as { id: string; nummer: string; geldig_tot: string }[])
      .map((o) => ({ soort: "offerte" as const, naam: o.nummer, tot: Date.parse(`${o.geldig_tot}T23:59:59Z`), aantal: 0, slot: false, weg: `/api/offertes/${o.id}/link` })),
    ...(db.prepare("SELECT u.id, u.gemaakt, k.naam FROM urenbriefjes u JOIN klanten k ON k.id = u.klant_id WHERE u.user_id=? AND u.status='open' AND u.token IS NOT NULL AND u.gemaakt>? ORDER BY u.gemaakt DESC").all(me, nu - 60 * 864e5) as { id: string; naam: string; gemaakt: number }[])
      .map((u) => ({ soort: "uren" as const, naam: u.naam, tot: u.gemaakt + 60 * 864e5, aantal: 0, slot: false, weg: `/api/briefjes/${u.id}` })),
    ...(db.prepare("SELECT l.id, l.titel, l.link_tot, (SELECT COUNT(*) FROM vragenlijst_antwoorden a WHERE a.lijst_id=l.id) AS aantal FROM vragenlijsten l WHERE l.user_id=? AND l.token IS NOT NULL AND l.link_tot>? ORDER BY l.link_tot").all(me, nu) as { id: string; titel: string; link_tot: number; aantal: number }[])
      .map((l) => ({ soort: "vragen" as const, naam: l.titel, tot: l.link_tot, aantal: l.aantal, slot: false, weg: `/api/vragenlijsten/${l.id}/link` })),
    ...links("klant", "SELECT p.klant_id AS id, 0 AS van, k.naam, p.expires AS tot, p.opened AS aantal, p.password_hash IS NOT NULL AS slot FROM klant_paginas p JOIN klanten k ON k.id=p.klant_id WHERE p.user_id=? AND p.token_hash IS NOT NULL AND p.expires>? ORDER BY p.expires",
      (r) => `/api/klanten/${r.id}/pagina/link`),
    ...links("tekenen", "SELECT m.id, s.id AS van, s.titel || ' · ' || m.naam AS naam, m.expires AS tot, m.opened AS aantal, m.password_hash IS NOT NULL AS slot FROM teken_mensen m JOIN teken_stukken s ON s.id=m.stuk_id WHERE m.user_id=? AND m.token_hash IS NOT NULL AND m.expires>? ORDER BY m.expires",
      (r) => `/api/tekenen/${r.van}/mensen/${r.id}/link`),
    ...links("geheim", "SELECT id, 0 AS van, naam, expires AS tot, opened AS aantal, slot FROM geheimlinks WHERE user_id=? AND klaar=1 AND expires>? AND (max IS NULL OR opened<max) ORDER BY expires", (r) => `/api/kluis/geheimlinks/${r.id}`),
  ];
}

export function deellinkRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/sharing/links", async (req) => ({ aan: linksVan(uid(req)), links: mijnDeellinks(uid(req)) }));
}
