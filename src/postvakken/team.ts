/**
 * De post in een gedeeld postvak verdelen: wie een gesprek op zich neemt, of het is afgehandeld, en notities die alleen jullie zien.
 *
 * Het gaat steeds om het hele gesprek (thread_key), zodat een antwoord vanzelf bij dezelfde persoon terechtkomt. Afgehandeld geldt
 * tot het laatste bericht van dat moment: schrijft de ander daarna weer, dan staat het gesprek weer open.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { getUser } from "../users.js";
import { integer, object, string } from "../apiContract.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { registreerVertrek } from "../vertrek/index.js";
import { postvak } from "./toegang.js";

const MAX_NOTITIES = 200, SCHRIJFT = 10 * 60_000;
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
registreerSoort({ id: "mail.toegewezen", onderdeel: "mail", naam: "Een gesprek voor jou", uitleg: "Iemand zet jouw naam bij een gesprek in een gedeeld postvak.", direct: true });
registreerSoort({ id: "mail.notitie", onderdeel: "mail", naam: "Notitie bij gedeelde mail", uitleg: "Bij een gesprek dat jij op je nam of waar je zelf een notitie bij schreef.", direct: true });

const naam = (id: number) => getUser(id)?.name || "Iemand";
/** Iedereen die in dit postvak mag. */
export const leden = (box: number) => db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ? ORDER BY user_id").pluck().all(box) as number[];

/** Is het gesprek in `g` afgehandeld? */
const KLAAR = "g.klaar_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.thread_key = g.thread_key AND +n.user_id = g.postvak_id AND n.id > g.klaar_id AND n.folder NOT IN ('sent','drafts','trash','spam'))";
const GESPREK = "SELECT 1 FROM gesprek_team g WHERE g.postvak_id = messages.user_id AND g.thread_key = messages.thread_key";
export const KEUZES = ["mij", "niemand", "klaar"] as const;
export type Keuze = (typeof KEUZES)[number];
/** Voorwaarde voor de lijst met mail; bij "mij" hoort deze persoon als waarde. */
export const teamSql = (k: Keuze) => (k === "mij" ? `EXISTS (${GESPREK} AND g.wie = ? AND NOT (${KLAAR}))` : k === "klaar" ? `messages.folder NOT IN ('sent','drafts','trash','spam') AND EXISTS (${GESPREK} AND ${KLAAR})`
  : `messages.user_id IN (SELECT user_id FROM postvakken) AND NOT EXISTS (${GESPREK} AND (g.wie IS NOT NULL OR ${KLAAR}))`);

const RECENT = 30 * 864e5;
/** Per gedeeld postvak van deze persoon: welke gesprekken van de laatste maand op antwoord wachten. Het laatste bericht kwam dus van buiten, en niemand handelde het af. */
export function postInBeeld(ik: number, nu = Date.now()) {
  const vakken = db.prepare("SELECT p.user_id AS id, u.name AS naam FROM postvak_leden l JOIN postvakken p ON p.user_id = l.postvak_id JOIN users u ON u.id = p.user_id AND u.status != 'removed' WHERE l.user_id = ? ORDER BY u.name COLLATE NOCASE").all(ik) as { id: number; naam: string }[];
  const open = db.prepare(`SELECT g.wie, MAX(m.date) AS sinds FROM messages m LEFT JOIN gesprek_team g ON g.postvak_id = m.user_id AND g.thread_key = m.thread_key
    WHERE m.user_id = ? AND m.folder = 'inbox' AND m.date > ? AND NOT EXISTS (SELECT 1 FROM messages s WHERE s.thread_key = m.thread_key AND +s.user_id = m.user_id AND s.folder = 'sent' AND s.date >= m.date)
      AND NOT (g.thread_key IS NOT NULL AND ${KLAAR}) GROUP BY m.thread_key`);
  return vakken.filter((v) => leden(v.id).length > 1).map((v) => {
    const rij = open.all(v.id, nu - RECENT) as { wie: number | null; sinds: number }[], per = new Map<number, number>();
    for (const r of rij) if (r.wie !== null) per.set(r.wie, (per.get(r.wie) ?? 0) + 1);
    return { ...v, open: rij.length, niemand: rij.filter((r) => r.wie === null).length, mij: per.get(ik) ?? 0, oudste: rij.length ? Math.min(...rij.map((r) => r.sinds)) : null,
      per: [...per].map(([id, n]) => ({ naam: naam(id), n })).sort((a, b) => b.n - a.n) };
  });
}

interface Stand { wie: number | null; klaar: number }
const standVan = (box: number, sleutel: string) => db.prepare(`SELECT g.wie, (${KLAAR}) AS klaar FROM gesprek_team g WHERE g.postvak_id = ? AND g.thread_key = ?`).get(box, sleutel) as Stand | undefined;

/** Voor de lijst: wie een gesprek doet en of het klaar is. Alleen bij mail in een postvak dat van meer mensen is. */
export function metTeam<T extends { id: number; postvak?: number; thread_key?: string }>(rijen: T[], ik: number): T[] {
  if (!rijen.some((r) => r.postvak !== ik)) return rijen;
  const notities = db.prepare("SELECT COUNT(*) FROM gesprek_notities WHERE postvak_id = ? AND thread_key = ?").pluck();
  return rijen.map((r) => {
    if (r.postvak === ik || !r.postvak || !r.thread_key) return r;
    const s = standVan(r.postvak, r.thread_key), n = notities.get(r.postvak, r.thread_key) as number;
    return s || n ? { ...r, team: { wie: s?.wie ? { id: s.wie, naam: naam(s.wie) } : null, klaar: !!s?.klaar, notities: n } } : r;
  });
}

/** Wie een melding krijgt van dit nieuwe bericht: doet iemand het gesprek al, dan alleen die. null = iedereen die dat wil. */
export function doetGesprek(berichtId: number): number | null {
  const wie = db.prepare(`SELECT g.wie FROM messages m JOIN gesprek_team g ON g.postvak_id = m.user_id AND g.thread_key = m.thread_key WHERE m.id = ?`).pluck().get(berichtId) as number | null | undefined;
  return wie ?? null;
}

/** Twee gesprekken blijken er één te zijn (src/mail/store.ts). */
export function gesprekVerhuist(box: number, van: string, naar: string) {
  db.prepare("UPDATE OR IGNORE gesprek_team SET thread_key = ? WHERE postvak_id = ? AND thread_key = ?").run(naar, box, van);
  db.prepare("UPDATE gesprek_notities SET thread_key = ? WHERE postvak_id = ? AND thread_key = ?").run(naar, box, van);
}
/** Iemand gaat uit een postvak (of helemaal weg): dan doet diegene daar geen gesprekken meer. */
export const uitPostvak = (wie: number, box?: number) => db.prepare(`UPDATE gesprek_team SET wie = NULL WHERE wie = ?${box === undefined ? "" : " AND postvak_id = ?"}`).run(...(box === undefined ? [wie] : [wie, box]));
export const wisGesprekken = (box: number) => { for (const t of ["gesprek_team", "gesprek_notities"]) db.prepare(`DELETE FROM ${t} WHERE postvak_id = ?`).run(box); };

registreerVertrek({ id: "post-verdelen", naam: "Gesprekken in gedeelde postvakken", eigen: true, wissen: (wie) => { uitPostvak(wie); wisGesprekken(wie); } });

export function postTeamRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Het gesprek van dit bericht, als het in een gedeeld postvak zit waar deze persoon in mag. */
  function gesprek(req: FastifyRequest, wijzigen = false) {
    const box = uid(req), m = db.prepare("SELECT id, thread_key, subject FROM messages WHERE id = ? AND user_id = ?").get((req.params as { id: string }).id, box) as { id: number; thread_key: string; subject: string | null } | undefined;
    if (!m) throw fail(404, "Dit bericht bestaat niet meer");
    if (box === persoon(req) || !postvak(box)) throw fail(400, "Dit kan alleen in een postvak dat je met anderen deelt");
    if (wijzigen && runtime.featureMissing("post-verdelen-v1")) throw fail(503, "Je servers worden nog bijgewerkt. Mail verdelen kan daarna.");
    return { ...m, box, ik: persoon(req) };
  }
  type G = ReturnType<typeof gesprek>;
  function toon({ box, thread_key, ik }: G) {
    const s = standVan(box, thread_key), sinds = Date.now() - SCHRIJFT;
    const notities = db.prepare("SELECT id, user_id, tekst, created FROM gesprek_notities WHERE postvak_id = ? AND thread_key = ? ORDER BY id").all(box, thread_key) as { id: number; user_id: number; tekst: string; created: number }[];
    // Iemand anders heeft net een concept op dit gesprek bewaard: dan hoef jij niet ook te antwoorden.
    const schrijft = db.prepare(`SELECT DISTINCT d.user_id FROM mail_drafts d JOIN postvak_leden l ON l.user_id = d.user_id AND l.postvak_id = ? WHERE d.user_id <> ? AND d.updated > ?
      AND json_extract(d.mail, '$.replyToId') IN (SELECT id FROM messages WHERE thread_key = ? AND +user_id = ?)`).pluck().all(box, ik, sinds, thread_key, box) as number[];
    return { mensen: leden(box).map((id) => ({ id, naam: naam(id) })), wie: s?.wie ?? null, klaar: !!s?.klaar, schrijft: schrijft.map(naam),
      notities: notities.map((n) => ({ id: n.id, naam: naam(n.user_id), ik: n.user_id === ik, tekst: n.tekst, op: n.created })) };
  }
  const over = (g: G, wie: number, soort: string, zin: string, sleutel?: string) =>
    meld(wie, soort, { titel: vertaalBericht(taalVoor(wie), zin, { los: true }), tekst: g.subject || vertaalBericht(taalVoor(wie), "(geen onderwerp)", { los: true }), vertaald: true, link: `mail/${g.id}`, sleutel });

  app.get("/api/postvakken/stand", async (req) => ({ vakken: postInBeeld(persoon(req)) }));
  app.get("/api/mail/messages/:id/team", async (req) => toon(gesprek(req)));

  app.put<{ Body: { wie?: number | null; klaar?: boolean } }>("/api/mail/messages/:id/team", {
    schema: { body: object({ wie: { ...integer(1), type: ["integer", "null"] }, klaar: { type: "boolean" } }) },
  }, async (req) => {
    const g = gesprek(req, true), oud = standVan(g.box, g.thread_key), { klaar } = req.body;
    const wie = req.body.wie === undefined ? oud?.wie ?? null : req.body.wie;
    if (wie !== null && wie !== oud?.wie && !leden(g.box).includes(wie)) throw fail(400, "Kies iemand die in dit postvak mag");
    // Wie iets afhandelt dat van niemand was, heeft het gedaan.
    const doet = klaar && wie === null && req.body.wie === undefined ? g.ik : wie;
    const laatste = () => db.prepare("SELECT MAX(id) FROM messages WHERE thread_key = ? AND +user_id = ?").pluck().get(g.thread_key, g.box) as number;
    db.prepare(`INSERT INTO gesprek_team VALUES (@box,@sleutel,@wie,@tot,@nu) ON CONFLICT(postvak_id, thread_key) DO UPDATE SET wie = excluded.wie, updated = excluded.updated${klaar === undefined ? "" : ", klaar_id = excluded.klaar_id"}`)
      .run({ box: g.box, sleutel: g.thread_key, wie: doet, tot: klaar ? laatste() : null, nu: Date.now() });
    if (doet !== null && doet !== oud?.wie && doet !== g.ik) over(g, doet, "mail.toegewezen", `${naam(g.ik)} heeft mail voor je`);
    return toon(g);
  });

  app.post<{ Body: { tekst: string } }>("/api/mail/messages/:id/notities", { schema: { body: object({ tekst: string(5000) }, ["tekst"]) } }, async (req) => {
    const g = gesprek(req, true), tekst = req.body.tekst.normalize("NFC").trim();
    if (!tekst) throw fail(400, "Schrijf eerst een notitie");
    const eerder = db.prepare("SELECT user_id FROM gesprek_notities WHERE postvak_id = ? AND thread_key = ?").pluck().all(g.box, g.thread_key) as number[];
    if (eerder.length >= MAX_NOTITIES) throw fail(400, "Er staan te veel notities bij dit gesprek. Haal er eerst een paar weg.");
    const id = Number(db.prepare("INSERT INTO gesprek_notities (postvak_id, thread_key, user_id, tekst, created) VALUES (?,?,?,?,?)").run(g.box, g.thread_key, g.ik, tekst, Date.now()).lastInsertRowid);
    const mag = leden(g.box), wie = standVan(g.box, g.thread_key)?.wie;
    for (const m of new Set([...(wie ? [wie] : []), ...eerder])) if (m !== g.ik && mag.includes(m)) over(g, m, "mail.notitie", `${naam(g.ik)} schreef een notitie bij mail`, `mailnotitie:${id}`);
    return toon(g);
  });
  app.delete<{ Params: { notitie: string } }>("/api/mail/messages/:id/notities/:notitie", { schema: { params: { type: "object", properties: { notitie: integer(1) } } } }, async (req) => {
    const g = gesprek(req, true);
    if (!db.prepare("DELETE FROM gesprek_notities WHERE id = ? AND postvak_id = ? AND thread_key = ? AND user_id = ?").run(req.params.notitie, g.box, g.thread_key, g.ik).changes) throw fail(404, "Deze notitie is er niet meer, of is niet van jou");
    return toon(g);
  });
}
