/**
 * Bestanden delen: met mensen in dezelfde cloud, en met een link voor wie geen account heeft.
 *
 * Mensen: een uitnodiging (resource_shares, kind "file") op een map of bestand geldt voor alles wat erin zit. Alles blijft
 * van de eigenaar: ook wat een ander erin zet telt bij hem mee en komt bij verwijderen in zijn prullenbak.
 * Links: staan uit tot de eigenaar van de cloud ze met zijn wachtwoord aanzet. Van een link bewaren we alleen de hash; hij
 * verloopt altijd en vervalt zodra het bestand weg is of de link wordt ingetrokken. Wat het label Vertrouwelijk heeft, opent alleen met een wachtwoord en niet
 * te lang (src/lekken/labellink.ts); achter elke andere link is het er gewoon niet.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, tokenFrom, tokenUser, uid } from "../auth.js";
import { getUser } from "../users.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { runtime } from "../cluster/runtime.js";
import { meld } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { pathOf } from "./store.js";
import { binnen, toonDeling } from "./linkmap.js";
import { ask, linkHooguit, linkPaginas, linksMag, linkStand, linkVraag, nieuweLink, ontgrendel, sha, unlocked, zegIn, type Slot } from "./linkslot.js";
import { stuurMap } from "./zip.js";
import { ontvangBlocked } from "./ontvangen.js";
import { fotoBlocked } from "../photos/bewerken.js";
import { magDelen } from "../gezin/kinderen.js";
import { publicBase } from "../adres.js";
import { linksOn } from "./linksaan.js";
import { gezien, gezienMap, houdtBij, linkNaam, linkVoor, ZEG } from "./gezien.js";
import { sendContent } from "./stuur.js";
import { blocked, fail, getFile, type FileRow } from "./basis.js";
import { magGedeeld } from "../kluis/plek.js";
import { list, object, string } from "../apiContract.js";
import { isVertrouwelijk, labelsVan, labelVan } from "../lekken/label.js";
import { dichtVoor, labelTot, linkRegel, magLabelLink } from "../lekken/labellink.js";
import { kijkDelingNa } from "../lekken/deling.js";


export const DELEN_FEATURE = "bestanden-delen-v1";
const sharingBlocked = () => blocked() ?? (runtime.featureMissing(DELEN_FEATURE) ? "Je servers worden nog bijgewerkt. Delen kan zodra alle dataservers de nieuwste versie draaien." : null);

// ───────── Mensen in je cloud ─────────

/** beheer = hernoemen, verplaatsen of weggooien: dat kan met wat in een gedeelde map zit, niet met die map zelf. */
export interface Access { file: FileRow; owner: boolean; write: boolean; beheer: boolean; root: number | null }

export function access(id: unknown, user: number): Access | null {
  const file = getFile(Number(id));
  if (!file) return null;
  if (file.user_id === user) return { file, owner: true, write: true, beheer: true, root: null };
  if (file.deleted_at || getUser(file.user_id)?.status !== "active") return null;
  const chain = pathOf(db, file.id).map((p) => p.id);
  const shares = db.prepare(`SELECT resource_id, role FROM resource_shares WHERE kind='file' AND status='accepted' AND member_id=? AND owner_id=? AND resource_id IN (${chain.map(() => "?")})`)
    .all(user, file.user_id, ...chain) as { resource_id: number; role: string }[];
  if (!shares.length) return null;
  const write = shares.filter((s) => s.role === "write");
  return { file, owner: false, write: write.length > 0, beheer: write.some((s) => s.resource_id !== file.id), root: chain.find((c) => shares.some((s) => s.resource_id === c))! };
}

/** Wat anderen met deze gebruiker delen: aangenomen en nog openstaande uitnodigingen. */
export const sharedWith = (user: number, status: "accepted" | "invited") => (db.prepare(`SELECT s.id AS share, s.role, f.* FROM resource_shares s JOIN files f ON f.id = s.resource_id AND f.user_id = s.owner_id
  WHERE s.kind='file' AND s.member_id=? AND s.status=? AND f.deleted_at IS NULL ORDER BY f.is_folder DESC, f.name COLLATE NOCASE, f.id`).all(user, status) as (FileRow & { share: string; role: string })[])
  .filter((f) => getUser(f.user_id)?.status === "active");

const nu = () => (linksOn() ? Date.now() : Number.MAX_SAFE_INTEGER);
/** Kan een ander dit lezen (ook op een klantpagina of in een gesprek), of is iemand daarvoor uitgenodigd? */
export const kijktMee = (id: number) => !!db.prepare("SELECT 1 FROM resource_shares WHERE kind='file' AND resource_id=? AND status!='declined' UNION ALL SELECT 1 FROM file_links WHERE file_id=? AND expires>? UNION ALL SELECT 1 FROM klant_pagina_dingen d JOIN klant_paginas p ON p.id=d.pagina_id WHERE d.soort='bestand' AND d.ding=? AND p.token_hash IS NOT NULL AND p.expires>? UNION ALL SELECT 1 FROM chat_bijlagen WHERE soort='bestand' AND ding=?").get(id, id, nu(), String(id), nu(), id);
/** Voor de eigenaar: staat hier een uitnodiging of een werkende link op? Met een ontvanglink kan iemand er alleen iets in zetten. */
export const isShared = (id: number) => kijktMee(id) || !!db.prepare("SELECT 1 FROM ontvang_links WHERE file_id=? AND expires>?").get(id, nu());

// ───────── Links ─────────

interface LinkRow extends Slot { user_id: number; file_id: number; created: number; opened: number; last_opened: number | null }

export function purgeLinks(now = Date.now()) {
  if (!runtime.isLeader() || sharingBlocked()) return;
  db.prepare("DELETE FROM file_links WHERE expires < ?").run(now);
  if (!fotoBlocked()) db.prepare("DELETE FROM album_links WHERE expires < ?").run(now);
  if (!ontvangBlocked()) db.prepare("DELETE FROM ontvang_links WHERE expires < ?").run(now);
}

export function delenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : sharingBlocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  const mine = (req: FastifyRequest<{ Params: { id: string } }>) => {
    const f = getFile(Number(req.params.id));
    if (!f || f.user_id !== uid(req) || f.deleted_at) throw fail(404, "Dit bestaat niet meer, of je bent niet de eigenaar");
    return f;
  };
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/delen", async (req) => {
    const f = mine(req), label = labelVan(f.id), regel = linkRegel(f.user_id);
    return {
      ...(label ? { vertrouwelijk: { map: label.eigen ? null : label.naam, mag: regel.mag, dagen: regel.dagen } } : f.is_folder && [...labelsVan(f.user_id)].some((id) => pathOf(db, id).some((p) => p.id === f.id)) ? { binnenin: true } : {}),
      mensen: (db.prepare("SELECT id, member_id, role, status FROM resource_shares WHERE kind='file' AND resource_id=? ORDER BY created").all(f.id) as { id: string; member_id: number; role: string; status: string }[])
        .map((s) => ({ id: s.id, naam: getUser(s.member_id)?.name ?? "Onbekend", schrijven: s.role === "write", status: s.status })),
      ...linkStand(uid(req)), klanten: db.prepare("SELECT k.id, k.naam FROM klant_pagina_dingen d JOIN klant_paginas p ON p.id=d.pagina_id JOIN klanten k ON k.id=p.klant_id WHERE d.soort='bestand' AND d.ding=? AND p.token_hash IS NOT NULL AND p.expires>? ORDER BY k.naam COLLATE NOCASE").all(String(f.id), Date.now()) as { id: string; naam: string }[],
      links: (db.prepare("SELECT * FROM file_links WHERE file_id=? AND expires>? ORDER BY created").all(f.id, Date.now()) as LinkRow[])
        .map((l) => ({ id: l.id, gemaakt: l.created, verloopt: label ? Math.min(l.expires, labelTot(l) || l.expires) : l.expires, ...(label && labelTot(l) <= Date.now() ? { stil: true } : {}), wachtwoord: !!l.password_hash, geopend: l.opened, laatst: l.last_opened, voor: linkNaam(l.id) })),
    };
  });
  /** Het antwoord bevat de link één keer; daarna is hij nergens meer op te vragen (zie ook operations.ts). */
  app.post<{ Params: { id: string }; Body: { dagen?: number; wachtwoord?: string; voor?: string; nagekeken?: string[] } }>("/api/bestanden/:id/links", {
    schema: { body: object({ ...linkVraag.properties, voor: string(80), nagekeken: list(string(40), 50) }) },
  }, async (req, reply) => {
    const me = uid(req), f = mine(req); magGedeeld(f.user_id, f.id);
    const dagen = isVertrouwelijk(f.id) ? magLabelLink(me, req.body, linkHooguit(me)) : req.body.dagen, mis = req.body.wachtwoord || !linkStand(me).linksAan ? null : await kijkDelingNa(me, f, req.body.nagekeken);
    if (mis) return reply.code(409).send(mis);
    const l = nieuweLink(me, { ...req.body, dagen }); magDelen(uid(req), `bestand:${f.id}`, f.name);
    db.prepare("INSERT INTO file_links (id, user_id, file_id, token_hash, password_hash, created, expires) VALUES (?,?,?,?,?,?,?)").run(l.id, uid(req), f.id, l.hash, l.wachtwoord, l.created, l.expires);
    linkVoor(l.id, uid(req), (req.body.voor ?? "").trim());
    return { id: l.id, url: `${publicBase(req)}/d/${l.token}`, verloopt: l.expires };
  });
  app.delete<{ Params: { id: string; link: string } }>("/api/bestanden/:id/links/:link", async (req, reply) => {
    const r = db.prepare("DELETE FROM file_links WHERE id=? AND file_id=? AND user_id=?").run(req.params.link, mine(req).id, uid(req));
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Deze link is al ingetrokken" });
  });
}

// ───────── De pagina voor wie de link krijgt ─────────

export async function linkRoutes(app: FastifyInstance) {
  linkPaginas(app);
  /** Onbekend, verlopen, ingetrokken of uitgezet: overal hetzelfde antwoord. */
  const find = (req: FastifyRequest<{ Params: { token: string } }>) => {
    checkRateLimit(`deel:${visitorKey(req.ip)}`, 600);
    const l = linksOn() && /^[\w-]{43}$/.test(req.params.token) ? db.prepare("SELECT * FROM file_links WHERE token_hash=?").get(sha(req.params.token)) as LinkRow | undefined : undefined;
    const root = l && l.expires > Date.now() ? getFile(l.file_id) : undefined;
    if (!l || !linksMag(l.user_id) || !root || root.deleted_at || root.user_id !== l.user_id || getUser(l.user_id)?.status !== "active") throw fail(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    const dicht = dichtVoor(l); if (dicht.size && isVertrouwelijk(root.id)) throw fail(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return { link: l, root, dicht };
  };
  /** De eigenaar die zijn eigen link probeert, telt niet mee. */
  const zelf = (req: FastifyRequest, link: LinkRow) => tokenUser(tokenFrom(req)) === link.user_id;
  const zag = (req: FastifyRequest, link: LinkRow, f: FileRow, opgehaald: boolean) => { if (!zelf(req, link)) gezien(f, { link: link.id, sinds: link.created }, opgehaald); };
  const zagMap = (req: FastifyRequest, link: LinkRow, map: FileRow, dicht: ReadonlySet<number>) => { if (!zelf(req, link)) gezienMap(map, { link: link.id, sinds: link.created }, dicht); };
  const page = async (req: FastifyRequest<{ Params: { token: string; id?: string } }>, reply: FastifyReply) => {
    const { link, root, dicht } = find(req), z = zegIn(reply);
    if (!unlocked(req, link)) return ask(reply);
    const at = req.params.id ? binnen(root, req.params.id, dicht) : root;
    if (!req.params.id && runtime.isLeader() && !sharingBlocked()) {
      db.prepare("UPDATE file_links SET opened=opened+1, last_opened=? WHERE id=?").run(Date.now(), link.id);
      meld(link.user_id, "delen.link", { vertaald: true, titel: vertaalBericht(taalVoor(link.user_id), "Je deellink is geopend"), tekst: root.name, link: root.parent_id ? `bestanden/${root.parent_id}` : "bestanden", sleutel: `link:${link.id}:${new Date().toISOString().slice(0, 10)}` });
    }
    const until = `<p class="klein">${z(`Deze link werkt tot ${new Date(link.expires).toLocaleDateString(streek(taalVan(req)), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" })}.`)}${houdtBij(link.user_id) ? ` ${z(ZEG)}` : ""}</p>`;
    return toonDeling(reply, { base: `/d/${req.params.token}`, root, at, onder: until, dicht });
  };
  // De link zelf is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const };
  app.get("/d/:token", quiet, page);
  app.get("/d/:token/:id", quiet, page);
  /** Alles in de map in één keer, of in een map die erin zit. */
  const zip = async (req: FastifyRequest<{ Params: { token: string; id?: string } }>, reply: FastifyReply) => {
    checkRateLimit(`deelzip:${visitorKey(req.ip)}`, 30);
    const { link, root, dicht } = find(req);
    if (!unlocked(req, link)) return reply.redirect(`/d/${req.params.token}`, 303);
    const map = req.params.id ? binnen(root, req.params.id, dicht) : root;
    if (!map.is_folder) throw fail(404, "Dit bestand is er niet meer.");
    zagMap(req, link, map, dicht); return stuurMap(reply, map, "ziplink", dicht);
  };
  app.get("/d/:token/zip", quiet, zip);
  app.get("/d/:token/:id/zip", quiet, zip);
  app.post<{ Params: { token: string }; Body: { wachtwoord?: string } }>("/d/:token", { ...quiet, bodyLimit: 4096 }, async (req, reply) => {
    const { link } = find(req);
    if (!ontgrendel(req, reply, link, `/d/${req.params.token}`)) return ask(reply, true);
    return reply.redirect(`/d/${req.params.token}`, 303);
  });
  app.get<{ Params: { token: string; id: string }; Querystring: { download?: string } }>("/d/:token/:id/inhoud/*", quiet, async (req, reply) => {
    const { link, root, dicht } = find(req);
    if (!unlocked(req, link)) return reply.redirect(`/d/${req.params.token}`, 303);
    const f = binnen(root, req.params.id, dicht);
    if (f.is_folder) throw fail(404, "Dit bestand is er niet meer.");
    zag(req, link, f, !!req.query.download); return sendContent(req, reply, f, !!req.query.download);
  });
}
