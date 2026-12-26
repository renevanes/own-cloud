import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db } from "./db.js";
import { requireAuth, uid } from "./auth.js";
import { OWNER_ID, findLogin, getUser, listUsers } from "./users.js";
import { integer, object, string } from "./apiContract.js";

import { plaatsNieuw } from "./omgevingen/index.js";
import { runtime } from "./cluster/runtime.js";
import { regels, VOOR_GASTEN } from "./inlogregels.js";
import { meld } from "./meldingen/index.js";
import { uitTeam } from "./taken/team.js";
import { vertaalBericht } from "./taal/berichten.js";
import { taalVoor } from "./taal/gebruiker.js";
import { deelMetGroep, delingId, delingVan, delingenVan, groepVanRij, stopDeling, uitGroep, werkBij } from "./groepen/delen.js";
import { deeltNamens, gast, groep, groepenVan, isGroepslid, ledenVan } from "./groepen/index.js";
import { eindeMis, eindes, zetEinde } from "./delen/einde.js";

export type SharedKind = "calendar" | "album" | "file" | "tasklist" | "note" | "addressbook";
const TABLE = { calendar: "calendars", album: "albums", file: "files", tasklist: "task_lists", note: "user_notes", addressbook: "adresboeken" } as const;
/** Hoe hetzelfde ding bij een omgeving heet (src/omgevingen). */
const OMG = { calendar: "agenda", album: "album", file: "bestand", tasklist: "takenlijst", note: "notitie", addressbook: "adresboek" } as const;
const PRULLENBAK: SharedKind[] = ["file", "note"];
/** Zonder deze functie op elke server kan iets nieuws nog niet gedeeld worden. */
const NODIG: Partial<Record<SharedKind, { functie: string; nog: string }>> = {
  file: { functie: "bestanden-delen-v1", nog: "Je servers worden nog bijgewerkt. Bestanden delen kan daarna." },
  tasklist: { functie: "lijstjes-delen-v1", nog: "Je servers worden nog bijgewerkt. Takenlijsten delen kan daarna." },
  addressbook: { functie: "adresboeken-v1", nog: "Je servers worden nog bijgewerkt. Adresboeken delen kan daarna." },
  note: { functie: "lijstjes-delen-v1", nog: "Je servers worden nog bijgewerkt. Notities delen kan daarna." },
};
export function resourceOwner(kind: SharedKind, id: unknown): number | null {
  return (db.prepare(`SELECT user_id FROM ${TABLE[kind]} WHERE id=?${PRULLENBAK.includes(kind) ? " AND deleted_at IS NULL" : ""}`).get(id) as { user_id: number } | undefined)?.user_id ?? null;
}
export function resourceAccess(kind: SharedKind, id: unknown, userId: number, write = false) {
  const owner = resourceOwner(kind, id);
  if (owner === null) return false;
  // Een agenda die iets volgt vult zichzelf: niemand wijzigt daar iets in, ook de eigenaar niet.
  if (write && kind === "calendar" && db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id=?").get(id)) return false;
  if (owner === userId) return true;
  const row = db.prepare("SELECT role FROM resource_shares WHERE kind=? AND resource_id=? AND member_id=? AND status='accepted'").get(kind, id, userId) as { role: string } | undefined;
  return !!row && (!write || row.role === "write");
}
export const calendarAccessSql = (alias: string) => `(${alias}.user_id = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.kind='calendar' AND rs.resource_id=${alias}.calendar_id AND rs.member_id=? AND rs.status='accepted'))`;
const gedeeld = (kind: SharedKind) => `(SELECT rs.resource_id FROM resource_shares rs WHERE rs.kind='${kind}' AND rs.member_id=? AND rs.status='accepted')`;
const vanAnder = (taak: string, ik: string) => `EXISTS (SELECT 1 FROM taak_team k WHERE k.task_id = ${taak}.id AND k.wie <> ${ik})`;
/**
 * Twee keer dezelfde gebruiker: taken van jezelf, en die in een lijst die met je gedeeld is. `doen` = alleen wat jij kunt doen: waar je
 * mag wijzigen, en niet wat een ander op zich nam (src/taken/team.ts).
 */
export const takenAccessSql = (alias: string, doen = false) => (doen
  ? `((${alias}.user_id = ? AND NOT ${vanAnder(alias, `${alias}.user_id`)}) OR ${alias}.id IN (SELECT ts.id FROM resource_shares rs JOIN tasks ts ON ts.list_id = rs.resource_id
      WHERE rs.kind='tasklist' AND rs.member_id=? AND rs.status='accepted' AND rs.role='write' AND NOT ${vanAnder("ts", "rs.member_id")}))`
  : `(${alias}.user_id = ? OR ${alias}.list_id IN ${gedeeld("tasklist")})`);
/** Twee keer dezelfde gebruiker: notities van jezelf en die met je gedeeld zijn (niet uit de prullenbak van de ander). */
export const notitieAccessSql = (alias: string) => `(${alias}.user_id = ? OR (${alias}.deleted_at IS NULL AND ${alias}.id IN ${gedeeld("note")}))`;
/** Wie er naast de eigenaar in een gedeelde takenlijst mag schrijven. */
export const lijstLeden = (lijst: number | null) => (lijst === null ? [] : db.prepare("SELECT member_id FROM resource_shares WHERE kind='tasklist' AND resource_id=? AND status='accepted' AND role='write'").pluck().all(lijst) as number[]);
/** Zo heten ze bij de omgevingen (src/omgevingen). */
const PLEK: Partial<Record<SharedKind, string>> = { calendar: "agenda", tasklist: "takenlijst", album: "album", note: "notitie", addressbook: "adresboek", file: "bestand" };
/** Het delen stopt omdat het ding zelf verdwijnt. */
export function stopDelen(kind: SharedKind, id: number) {
  if (PLEK[kind]) db.prepare("DELETE FROM omgeving_plek WHERE soort=? AND ding=?").run(PLEK[kind], String(id)); // een nummer kan opnieuw gebruikt worden
  for (const s of db.prepare("SELECT kind, resource_id, member_id FROM resource_shares WHERE kind=? AND resource_id=?").all(kind, id) as Deling[]) if (kind === "tasklist") uitTeam(id, s.member_id);
  for (const tabel of ["resource_shares", "groep_delingen"]) db.prepare(`DELETE FROM ${tabel} WHERE kind=? AND resource_id=?`).run(kind, id);
}
/** Drie keer dezelfde gebruiker: van jezelf, in een album van jezelf, of in een album dat met je gedeeld is. */
export const photoAccessSql = (alias: string) => `(${alias}.user_id=? OR (${alias}.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM album_photos ap JOIN albums a ON a.id=ap.album_id WHERE ap.photo_id=${alias}.id AND (
      a.user_id=? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id=? AND s.status='accepted')))))`;
export function accessiblePhoto(id: unknown, userId: number) {
  return !!db.prepare(`SELECT 1 FROM photos p WHERE p.id=? AND ${photoAccessSql("p")}`).get(id, userId, userId, userId);
}

type Deling = { kind: string; resource_id: number; member_id: number };
/** Delen stopt voor iemand. Album: de foto's die diegene er zelf in zette, gaan er weer uit (ze blijven in zijn eigen foto's). Takenlijst: hij doet er geen taken meer. */
export function doetNietMeerMee(share: Deling) {
  if (share.kind === "tasklist") uitTeam(share.resource_id, share.member_id);
  if (share.kind === "album") db.prepare("DELETE FROM album_photos WHERE album_id=? AND photo_id IN (SELECT id FROM photos WHERE user_id=?)").run(share.resource_id, share.member_id);
}

/** Eén keer delen stoppen, met één persoon of met een hele groep, en alles wat daarbij hoort. Geeft terug wat het was. */
export function stopEen(id: string): { kind: string; owner_id: number } | undefined {
  const deling = delingVan(id);
  if (deling) { stopDeling(deling); return deling; }
  if (uitGroep(id)) return undefined; // één lid eruit halen gaat via de groep
  const row = db.prepare("SELECT * FROM resource_shares WHERE id=?").get(id) as { id: string; kind: string; resource_id: number; owner_id: number; member_id: number } | undefined;
  if (row) db.transaction(() => { doetNietMeerMee(row); db.prepare("DELETE FROM resource_shares WHERE id=?").run(row.id); werkBij(row.kind, row.resource_id); })();
  return row;
}

/** Voor de lijsten met agenda's en albums: van wie iets is, en of de eigenaar het met iemand deelt. Zonder shareId kun je er niet zelf mee stoppen: het komt uit een groep. */
export function withSharing<T extends { id: number; ownerId: number }>(kind: SharedKind, rows: T[], userId: number) {
  const shared = new Set(db.prepare("SELECT DISTINCT resource_id FROM resource_shares WHERE kind=? AND owner_id=? AND status!='declined'").pluck().all(kind, userId) as number[]);
  const mine = new Map((db.prepare("SELECT resource_id, id FROM resource_shares WHERE kind=? AND member_id=? AND status='accepted'").all(kind, userId) as { resource_id: number; id: string }[]).map((r) => [r.resource_id, uitGroep(r.id) ? null : r.id]));
  return rows.map((r) => ({ ...r, beheer: deeltNamens(r.ownerId, userId), shared: r.ownerId === userId && shared.has(r.id), ownerName: r.ownerId === userId ? null : getUser(r.ownerId)?.name ?? "Onbekend", shareId: r.ownerId === userId ? null : mine.get(r.id) ?? null }));
}

const WAT = { calendar: "een agenda", album: "een album", file: "een map of bestand", tasklist: "een takenlijst", note: "een notitie", addressbook: "een adresboek" } as const;
/** Hoe het heet; undefined als het er niet meer is. */
function naam(kind: SharedKind, id: number): string | undefined {
  if (!TABLE[kind]) return undefined; // gedeeld door een nieuwere versie
  const n = db.prepare(`SELECT ${kind === "note" ? "title" : "name"} FROM ${TABLE[kind]} WHERE id=?`).pluck().get(id) as string | undefined;
  return n === "" ? "Notitie zonder titel" : n;
}
const naamVan = (kind: SharedKind, id: number) => naam(kind, id) ?? "";

export function sharingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Met wie je kunt delen: iedereen met een actief account in deze cloud, behalve jijzelf. */
  const gastenVan = (me: number) => (db.prepare(`SELECT g.user_id AS id, u.name, g.email AS address FROM gasten g JOIN users u ON u.id = g.user_id AND u.status IN ('invited','active') WHERE (? = ${OWNER_ID} OR g.door = ?) AND (g.tot IS NULL OR g.tot > ?) ORDER BY u.name COLLATE NOCASE`).all(me, me, Date.now()) as { id: number; name: string; address: string }[]).map((g) => ({ ...g, gast: true as const }));
  app.get("/api/sharing/people", async (req) => [
    ...listUsers().filter((u) => u.status === "active" && u.id !== uid(req)).map((u) => ({ id: u.id, name: u.name, address: u.address })),
    ...(regels.gasten.magUitnodigen(uid(req)) ? gastenVan(uid(req)) : []),
    ...groepenVan(uid(req)).map((g) => ({ id: g.id, name: g.naam, address: `groep:${g.id}`, groep: true, leden: ledenVan(g.id).map((l) => l.id) })),
  ]);
  /** `beheer` = je kunt dit delen stoppen: het is van jou, of van een groep die je beheert. Wat je met een groep deelt is één regel, niet één per lid. Bij wat je uit een groep krijgt, staat in `groep` welke. */
  app.get("/api/sharing", async (req) => {
    const me = uid(req), van = [me, ...groepenVan(me).map((g) => g.id).filter((g) => deeltNamens(g, me))], plek = van.map(() => "?").join(",");
    const rijen = (db.prepare(`SELECT * FROM resource_shares WHERE owner_id IN (${plek}) OR member_id=? ORDER BY created DESC`).all(...van, me) as any[]).filter((s) => s.member_id === me || !uitGroep(s.id));
    const groepen = van.flatMap((owner) => delingenVan({ owner })).filter((d) => d.groep_id !== d.owner_id).map((d) => ({ ...d, id: delingId(d), member_id: d.groep_id, status: "accepted" }));
    const tot = eindes();
    return [...groepen, ...rijen].map((s: any) => ({
      ...s, tot: tot.get(s.member_id === me && uitGroep(s.id) ? s.id.slice(0, s.id.lastIndexOf(":")) : s.id) ?? null, beheer: van.includes(s.owner_id), owner: getUser(s.owner_id)?.name, member: getUser(s.member_id)?.name, ...(s.member_id === me && uitGroep(s.id) ? { groep: groepVanRij(s.id) } : {}),
      name: naam(s.kind, s.resource_id) ?? "Verwijderd",
    }));
  });
  app.post<{ Body: { kind: SharedKind; resourceId: number; member: string; role: "read" | "write"; tot?: number | null } }>("/api/sharing", {
    schema: { body: object({ kind: { enum: Object.keys(TABLE) }, resourceId: integer(1), member: string(320), role: { enum: ["read", "write"] }, tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ["kind", "resourceId", "member", "role"]) },
  }, async (req, reply) => {
    const b = req.body, me = uid(req), owner = resourceOwner(b.kind, b.resourceId);
    if (owner === null || !deeltNamens(owner, me)) return reply.code(403).send({ error: "Alleen de eigenaar kan dit delen" });
    const mis = eindeMis(b.tot);
    if (mis) return reply.code(400).send({ error: mis });
    const nodig = NODIG[b.kind];
    if (nodig && runtime.featureMissing(nodig.functie)) return reply.code(503).header("Retry-After", "30").send({ error: nodig.nog });
    if (uitGroep(b.member)) {
      const g = groep(Number(b.member.slice(6)));
      if (!g || !isGroepslid(g.id, me)) return reply.code(400).send({ error: "Kies een groep waar je zelf in zit" });
      if (g.id === owner) return reply.code(400).send({ error: "Deze groep heeft dit al" });
      const al = delingVan(delingId({ groep_id: g.id, kind: b.kind, resource_id: b.resourceId }));
      const id = deelMetGroep({ groep_id: g.id, kind: b.kind, resource_id: b.resourceId, owner_id: owner, role: b.role });
      zetEinde(id, b.tot);
      if (!al) for (const l of ledenVan(g.id)) if (l.id !== me) meld(l.id, "delen.uitnodiging", { titel: vertaalBericht(taalVoor(l.id), `${getUser(me)?.name ?? "Iemand"} deelt ${WAT[b.kind]} met de groep ${g.naam}`), vertaald: true, tekst: naamVan(b.kind, b.resourceId), link: "instellingen/delen" });
      return { ok: true, id };
    }
    const member = findLogin(b.member);
    const buiten = member ? gast(member.id) : undefined; // een gast mag je al iets geven voordat hij zijn wachtwoord koos
    if (buiten && !(regels.gasten.magUitnodigen(me) && VOOR_GASTEN.includes(b.kind))) return reply.code(403).send({ error: regels.gasten.magUitnodigen(me) ? "Dit kun je niet met een gast delen" : "Je mag hier geen gasten uitnodigen. De eigenaar van de cloud kan dat aanzetten." });
    if (!member || member.id === me || (member.status !== "active" && !(buiten && member.status === "invited"))) return reply.code(400).send({ error: "Kies een actieve andere gebruiker van deze cloud" });
    const previous = db.prepare("SELECT id FROM resource_shares WHERE kind=? AND resource_id=? AND member_id=?").get(b.kind, b.resourceId, member.id) as { id: string } | undefined;
    if (previous && uitGroep(previous.id)) return reply.code(409).send({ error: `${member.name} kan hier al bij via de groep ${groepVanRij(previous.id)}` });
    const id = previous?.id ?? crypto.randomUUID();
    db.prepare("INSERT INTO resource_shares VALUES (?,?,?,?,?,?,'invited',?) ON CONFLICT(kind,resource_id,member_id) DO UPDATE SET role=excluded.role,status='invited'")
      .run(id, b.kind, b.resourceId, owner, member.id, b.role, Date.now());
    zetEinde(id, b.tot);
    // Een gast is al uitgenodigd: hij hoeft niet per map nog eens ja te zeggen.
    if (buiten) { db.prepare("UPDATE resource_shares SET status='accepted' WHERE id=?").run(id); if (b.kind === "tasklist" && b.role === "read") uitTeam(b.resourceId, member.id); return { ok: true, id }; }
    meld(member.id, "delen.uitnodiging", { titel: vertaalBericht(taalVoor(member.id), `${getUser(me)?.name ?? "Iemand"} deelt ${WAT[b.kind]} met je`), vertaald: true, tekst: naamVan(b.kind, b.resourceId), link: "instellingen/delen" });
    return { ok: true, id };
  });
  app.post<{ Params: { id: string }; Body: { accept: boolean } }>("/api/sharing/:id/respond", { schema: { body: object({ accept: { type: "boolean" } }, ["accept"]) } }, async (req, reply) => {
    const row = db.prepare("SELECT * FROM resource_shares WHERE id=? AND member_id=? AND status='invited'").get(req.params.id, uid(req)) as any;
    if (!row || resourceOwner(row.kind, row.resource_id) !== row.owner_id || getUser(row.owner_id)?.status !== "active") return reply.code(404).send({ error: "Uitnodiging bestaat niet meer" });
    db.transaction(() => {
      db.prepare("UPDATE resource_shares SET status=? WHERE id=?").run(req.body.accept ? "accepted" : "declined", row.id);
      if (!req.body.accept) doetNietMeerMee(row); else if (row.kind === "tasklist" && row.role === "read") uitTeam(row.resource_id, row.member_id);
      // Aangenomen met een omgeving open: daar hoort het dan bij jou. De ander ziet dat niet.
      if (req.body.accept) plaatsNieuw(req, uid(req), OMG[row.kind as SharedKind], row.resource_id);
    })();
    for (const naar of groep(row.owner_id) ? ledenVan(row.owner_id).filter((l) => l.beheer).map((l) => l.id) : [row.owner_id]) meld(naar, "delen.antwoord", { vertaald: true, titel: vertaalBericht(taalVoor(naar), req.body.accept ? `${getUser(row.member_id)?.name ?? "Iemand"} doet mee` : `${getUser(row.member_id)?.name ?? "Iemand"} doet niet mee`, { los: true }), tekst: naamVan(row.kind, row.resource_id), link: "instellingen/delen" });
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/sharing/:id", async (req, reply) => {
    const deling = delingVan(req.params.id);
    if (!deling && uitGroep(req.params.id)) return reply.code(409).send({ error: "Dit komt uit een groep. Een beheerder van de groep kan je eruit halen." });
    const s = deling ?? db.prepare("SELECT owner_id, member_id FROM resource_shares WHERE id=?").get(req.params.id) as { owner_id: number; member_id?: number } | undefined;
    if (!s || (deling && deling.owner_id === deling.groep_id) || !(deeltNamens(s.owner_id, uid(req)) || ("member_id" in s && s.member_id === uid(req)))) return reply.code(404).send({ error: "Niet gevonden" });
    stopEen(req.params.id);
    return { ok: true };
  });
}
