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
import { deelMetGroep, delingId, delingVan, delingenVan, groepVanRij, uitGroep } from "./groepen/delen.js";
import { deeltNamens, gast, groep, groepenVan, isGroepslid, ledenVan } from "./groepen/index.js";
import { eindeMis, eindes, zetEinde, stopEen } from "./delen/einde.js";
import { type SharedKind, TABLE, resourceOwner } from "./delen/toegang.js";
import { magGedeeld } from "./kluis/plek.js";
import { doetNietMeerMee } from "./delen/stoppen.js";
import { magDelen } from "./gezin/kinderen.js";
import { clouds } from "./verbonden/haak.js";
import { bijSchaduw, ECHTE_GAST, mensenVan, soortenVoor } from "./verbonden/schaduw.js";

/** Hoe hetzelfde ding bij een omgeving heet (src/omgevingen). */
const OMG = { calendar: "agenda", album: "album", file: "bestand", tasklist: "takenlijst", note: "notitie", addressbook: "adresboek", wiki: "wiki" } as const;
/** Zonder deze functie op elke server kan iets nieuws nog niet gedeeld worden. */
const NODIG: Partial<Record<SharedKind, { functie: string; nog: string }>> = {
  file: { functie: "bestanden-delen-v1", nog: "Je servers worden nog bijgewerkt. Bestanden delen kan daarna." },
  tasklist: { functie: "lijstjes-delen-v1", nog: "Je servers worden nog bijgewerkt. Takenlijsten delen kan daarna." },
  addressbook: { functie: "adresboeken-v1", nog: "Je servers worden nog bijgewerkt. Adresboeken delen kan daarna." },
  wiki: { functie: "wiki-v1", nog: "Je servers worden nog bijgewerkt. Een ruimte in de wiki delen kan daarna." },
  note: { functie: "lijstjes-delen-v1", nog: "Je servers worden nog bijgewerkt. Notities delen kan daarna." },
};

/** Voor de lijsten met agenda's en albums: van wie iets is, en of de eigenaar het met iemand deelt. Zonder shareId kun je er niet zelf mee stoppen: het komt uit een groep. */
export function withSharing<T extends { id: number; ownerId: number }>(kind: SharedKind, rows: T[], userId: number) {
  const shared = new Set(db.prepare("SELECT DISTINCT resource_id FROM resource_shares WHERE kind=? AND owner_id=? AND status!='declined'").pluck().all(kind, userId) as number[]);
  const mine = new Map((db.prepare("SELECT resource_id, id FROM resource_shares WHERE kind=? AND member_id=? AND status='accepted'").all(kind, userId) as { resource_id: number; id: string }[]).map((r) => [r.resource_id, uitGroep(r.id) ? null : r.id]));
  return rows.map((r) => ({ ...r, beheer: deeltNamens(r.ownerId, userId), shared: r.ownerId === userId && shared.has(r.id), ownerName: r.ownerId === userId ? null : getUser(r.ownerId)?.name ?? "Onbekend", shareId: r.ownerId === userId ? null : mine.get(r.id) ?? null }));
}

const WAT = { calendar: "een agenda", album: "een album", file: "een map of bestand", tasklist: "een takenlijst", note: "een notitie", addressbook: "een adresboek", wiki: "een ruimte in de wiki" } as const;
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
  const gastenVan = (me: number) => (db.prepare(`SELECT g.user_id AS id, u.name, g.email AS address FROM gasten g JOIN users u ON u.id = g.user_id AND u.status IN ('invited','active') WHERE (? = ${OWNER_ID} OR g.door = ?) AND (g.tot IS NULL OR g.tot > ?) AND g.${ECHTE_GAST} ORDER BY u.name COLLATE NOCASE`).all(me, me, Date.now()) as { id: number; name: string; address: string }[]).map((g) => ({ ...g, gast: true as const }));
  app.get("/api/sharing/people", async (req) => [
    ...listUsers().filter((u) => u.status === "active" && u.id !== uid(req)).map((u) => ({ id: u.id, name: u.name, address: u.address })),
    ...(regels.gasten.magUitnodigen(uid(req)) ? gastenVan(uid(req)) : []),
    ...(clouds.mag(uid(req)) ? mensenVan(uid(req)).filter((m) => !m.gestopt).map((m) => ({ id: m.schaduw, name: m.naam, address: `${m.id}@${m.host}`, cloud: m.host, soorten: soortenVoor(m) })) : []),
    ...groepenVan(uid(req)).map((g) => ({ id: g.id, name: g.naam, address: `groep:${g.id}`, groep: true, leden: ledenVan(g.id).map((l) => l.id) })),
  ]);
  /** `beheer` = je kunt dit delen stoppen: het is van jou, of van een groep die je beheert. Wat je met een groep deelt is één regel, niet één per lid. Bij wat je uit een groep krijgt, staat in `groep` welke. */
  app.get("/api/sharing", async (req) => {
    const me = uid(req), van = [me, ...groepenVan(me).map((g) => g.id).filter((g) => deeltNamens(g, me))], plek = van.map(() => "?").join(",");
    const rijen = (db.prepare(`SELECT * FROM resource_shares WHERE owner_id IN (${plek}) OR member_id=? ORDER BY created DESC`).all(...van, me) as any[]).filter((s) => s.member_id === me || !uitGroep(s.id));
    const groepen = van.flatMap((owner) => delingenVan({ owner })).filter((d) => d.groep_id !== d.owner_id).map((d) => ({ ...d, id: delingId(d), member_id: d.groep_id, status: "accepted" }));
    const tot = eindes();
    return [...clouds.uitnodigingen(me), ...[...groepen, ...rijen].map((s: any) => ({
      ...s, tot: tot.get(s.member_id === me && uitGroep(s.id) ? s.id.slice(0, s.id.lastIndexOf(":")) : s.id) ?? null, beheer: van.includes(s.owner_id), owner: getUser(s.owner_id)?.name, member: getUser(s.member_id)?.name, ...(s.member_id === me && uitGroep(s.id) ? { groep: groepVanRij(s.id) } : {}),
      name: naam(s.kind, s.resource_id) ?? "Verwijderd",
    }))];
  });
  app.post<{ Body: { kind: SharedKind; resourceId: number; member: string; role: "read" | "write"; tot?: number | null } }>("/api/sharing", {
    schema: { body: object({ kind: { enum: Object.keys(TABLE) }, resourceId: integer(1), member: string(320), role: { enum: ["read", "write"] }, tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ["kind", "resourceId", "member", "role"]) },
  }, async (req, reply) => {
    const b = req.body, me = uid(req), owner = resourceOwner(b.kind, b.resourceId);
    if (owner === null || !deeltNamens(owner, me)) return reply.code(403).send({ error: "Alleen de eigenaar kan dit delen" });
    if (b.kind === "file") magGedeeld(owner, b.resourceId);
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
    const cloud = member ? bijSchaduw(member.id) : undefined, geen = cloud && clouds.mis(cloud, me, b.kind); // iemand in een andere cloud (src/verbonden)
    if (geen) return reply.code(403).send({ error: geen });
    if (cloud) magDelen(me, `cloud:${b.kind}-${b.resourceId}`, naamVan(b.kind, b.resourceId));
    const buiten = member && !cloud ? gast(member.id) : undefined; // een gast mag je al iets geven voordat hij zijn wachtwoord koos
    if (buiten && !(regels.gasten.magUitnodigen(me) && VOOR_GASTEN.includes(b.kind))) return reply.code(403).send({ error: regels.gasten.magUitnodigen(me) ? "Dit kun je niet met een gast delen" : "Je mag hier geen gasten uitnodigen. De eigenaar van de cloud kan dat aanzetten." });
    if (!member || member.id === me || (member.status !== "active" && !(buiten && member.status === "invited"))) return reply.code(400).send({ error: "Kies een actieve andere gebruiker van deze cloud" });
    const previous = db.prepare("SELECT id FROM resource_shares WHERE kind=? AND resource_id=? AND member_id=?").get(b.kind, b.resourceId, member.id) as { id: string } | undefined;
    if (previous && uitGroep(previous.id)) return reply.code(409).send({ error: `${member.name} kan hier al bij via de groep ${groepVanRij(previous.id)}` });
    const id = previous?.id ?? crypto.randomUUID();
    db.prepare("INSERT INTO resource_shares VALUES (?,?,?,?,?,?,'invited',?) ON CONFLICT(kind,resource_id,member_id) DO UPDATE SET role=excluded.role,status='invited'")
      .run(id, b.kind, b.resourceId, owner, member.id, b.role, Date.now());
    zetEinde(id, b.tot);
    if (cloud) { clouds.na(cloud.schaduw); return { ok: true, id }; }
    // Een gast is al uitgenodigd: hij hoeft niet per map nog eens ja te zeggen.
    if (buiten) { db.prepare("UPDATE resource_shares SET status='accepted' WHERE id=?").run(id); if (b.kind === "tasklist" && b.role === "read") uitTeam(b.resourceId, member.id); return { ok: true, id }; }
    meld(member.id, "delen.uitnodiging", { titel: vertaalBericht(taalVoor(member.id), `${getUser(me)?.name ?? "Iemand"} deelt ${WAT[b.kind]} met je`), vertaald: true, tekst: naamVan(b.kind, b.resourceId), link: "instellingen/delen" });
    return { ok: true, id };
  });
  app.post<{ Params: { id: string }; Body: { accept: boolean } }>("/api/sharing/:id/respond", { schema: { body: object({ accept: { type: "boolean" } }, ["accept"]) } }, async (req, reply) => {
    if (req.params.id.startsWith("cloud:")) return clouds.antwoord(req, uid(req), req.params.id, req.body.accept) ? { ok: true } : reply.code(404).send({ error: "Uitnodiging bestaat niet meer" });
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
    if (req.params.id.startsWith("cloud:")) return clouds.stop(uid(req), req.params.id) ? { ok: true } : reply.code(404).send({ error: "Niet gevonden" });
    const deling = delingVan(req.params.id);
    if (!deling && uitGroep(req.params.id)) return reply.code(409).send({ error: "Dit komt uit een groep. Een beheerder van de groep kan je eruit halen." });
    const s = deling ?? db.prepare("SELECT owner_id, member_id FROM resource_shares WHERE id=?").get(req.params.id) as { owner_id: number; member_id?: number } | undefined;
    if (!s || (deling && deling.owner_id === deling.groep_id) || !(deeltNamens(s.owner_id, uid(req)) || ("member_id" in s && s.member_id === uid(req)))) return reply.code(404).send({ error: "Niet gevonden" });
    stopEen(req.params.id); for (const id of [s.owner_id, "member_id" in s ? s.member_id : 0]) if (id) clouds.na(id);
    return { ok: true };
  });
}
