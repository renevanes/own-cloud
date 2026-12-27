/**
 * Eerdere versies van een notitie. Gaat iemand een notitie wijzigen die al even hetzelfde was, dan bewaren we eerst hoe hij was. Wie een half uur
 * doortypt maakt dus geen dertig versies. Ze blijven even lang als oude versies van een bestand (src/bewaren.ts), en gaan mee weg met de notitie.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { versieAantal, versieDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { resourceAccess } from "../delen/toegang.js";
import { SAMEN_FEATURE } from "../samen/index.js";
import { getUser } from "../users.js";
import { fail } from "./basis.js";

/** Alles wat iemand kort na elkaar wijzigt, hoort bij dezelfde keer schrijven; na een uur doortypen komt er toch een versie bij. */
const KEER = 10 * 60_000, UUR = 6 * KEER, DAG = 864e5;
interface Rij { id: number; note_id: number; title: string; body: string; versie: number; gemaakt: number; door: string }
const namen = (r: { door: string }[]) => new Set(r.flatMap((v) => JSON.parse(v.door) as number[]));

/** Vlak voordat de tekst verandert, in dezelfde transactie. `door` = wie er iets aan veranderden. Gaat een ander verder, dan staat wat jij schreef er ook als versie bij. */
export function onthoudVersie(n: { id: number; user_id: number; title: string; body: string; created: number; updated: number }, door: number[], nu = Date.now()) {
  if (runtime.featureMissing(SAMEN_FEATURE) || !n.title.trim() && !n.body.trim()) return;
  const net = db.prepare("SELECT id, door FROM notitie_versies WHERE note_id = ? AND gemaakt > ? ORDER BY id DESC").all(n.id, nu - UUR) as Rij[];
  const wie = net.length ? namen(net) : new Set(nu - n.created < UUR ? [n.user_id] : []);
  if (nu - n.updated < KEER && door.every((d) => wie.has(d))) {
    if (net.length && door.some((d) => !namen(net.slice(0, 1)).has(d))) db.prepare("UPDATE notitie_versies SET door = ? WHERE id = ?").run(JSON.stringify([...namen([net[0], { door: JSON.stringify(door) }])]), net[0].id);
    return;
  }
  db.prepare("INSERT INTO notitie_versies (note_id, title, body, versie, gemaakt, door) VALUES (?,?,?,?,?,?)").run(n.id, n.title, n.body, n.updated, nu, JSON.stringify(door));
  db.prepare("DELETE FROM notitie_versies WHERE note_id = ? AND id NOT IN (SELECT id FROM notitie_versies WHERE note_id = ? ORDER BY id DESC LIMIT ?)").run(n.id, n.id, versieAantal(n.user_id));
}
/** Elke dag (store.ts): wat te oud is gaat weg. Hoe lang iets blijft, kiest de eigenaar van de notitie. */
export function ruimVersies(nu = Date.now()) {
  if (runtime.featureMissing(SAMEN_FEATURE)) return;
  for (const u of db.prepare("SELECT DISTINCT n.user_id FROM notitie_versies v JOIN user_notes n ON n.id = v.note_id").pluck().all() as number[])
    db.prepare("DELETE FROM notitie_versies WHERE gemaakt < ? AND note_id IN (SELECT id FROM user_notes WHERE user_id = ?)").run(nu - versieDagen(u) * DAG, u);
}

export function notitieVersieRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Wie een notitie van een ander ziet, ziet geen versies van voor het delen: daar kan iets in staan wat er eerst uit moest. */
  const van = (id: number, wie: number) => {
    const n = db.prepare("SELECT user_id FROM user_notes WHERE id = ? AND deleted_at IS NULL").get(id) as { user_id: number } | undefined;
    if (!n || !resourceAccess("note", id, wie)) throw fail(404, "Deze notitie bestaat niet meer");
    return n.user_id === wie ? 0 : db.prepare("SELECT created FROM resource_shares WHERE kind = 'note' AND resource_id = ? AND member_id = ? AND status = 'accepted'").pluck().get(id, wie) as number ?? Infinity;
  };
  const naam = (id: number, wie: number) => (id === wie ? null : getUser(id)?.name || "Iemand");
  app.get<{ Params: { id: string } }>("/api/notities/:id/versies", async (req) => {
    const id = Number(req.params.id), wie = uid(req), vanaf = van(id, wie);
    return { dagen: versieDagen(wie), items: (db.prepare("SELECT id, title, substr(body, 1, 200) AS body, versie, door FROM notitie_versies WHERE note_id = ? AND versie >= ? ORDER BY id DESC LIMIT 200").all(id, vanaf) as Rij[])
      .map((v) => ({ id: v.id, titel: v.title, begin: v.body.replace(/\s+/g, " ").trim().slice(0, 120), van: v.versie, gewijzigdDoor: (JSON.parse(v.door) as number[]).map((d) => naam(d, wie)) })) };
  });
  app.get<{ Params: { id: string; versie: string } }>("/api/notities/:id/versies/:versie", async (req) => {
    const id = Number(req.params.id), v = db.prepare("SELECT * FROM notitie_versies WHERE id = ? AND note_id = ? AND versie >= ?").get(Number(req.params.versie), id, van(id, uid(req))) as Rij | undefined;
    if (!v) throw fail(404, "Deze versie is er niet meer");
    return { id: v.id, titel: v.title, tekst: v.body, van: v.versie };
  });
}
