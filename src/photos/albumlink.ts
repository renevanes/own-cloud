/**
 * Een album delen met een link, ook voor wie geen account heeft (het slot en de pagina: bestanden/linkslot.ts).
 *
 * Wie de link heeft, ziet alleen de foto's van de eigenaar van het album: wat anderen erin zetten, hebben zij niet openbaar
 * gemaakt. Alles wordt opnieuw gemaakt voordat het de deur uitgaat, dus zonder de plaats en andere gegevens uit het origineel.
 */
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { meld } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { ask, esc, html, linkPaginas, linksMag, linkStand, linkVraag, nieuweLink, ontgrendel, sha, unlocked, zegIn, type Slot } from "../bestanden/linkslot.js";
import { beeld, schoneVideo, type FotoRij } from "./beeld.js";
import { fotoBlocked } from "./bewerken.js";
import { sendFileRange } from "../bereik.js";
import { magDelen } from "../gezin/kinderen.js";
import { publicBase } from "../adres.js";
import { linksOn } from "../bestanden/linksaan.js";

const PER_PAGINA = 120;
interface LinkRow extends Slot { user_id: number; album_id: number; created: number; opened: number; last_opened: number | null }
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });

export async function albumLinkRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => paginas(s));
}

function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : fotoBlocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  type Vraag = { Params: { id: string; link: string }; Body: { dagen?: number; wachtwoord?: string } };
  const mijn = (req: FastifyRequest<Vraag>) => {
    const id = db.prepare("SELECT id FROM albums WHERE id=? AND user_id=?").pluck().get(req.params.id, uid(req)) as number | undefined;
    if (!id) throw fout(404, "Dit album bestaat niet meer, of je bent niet de eigenaar");
    return id;
  };
  app.get<Vraag>("/api/albums/:id/delen", async (req) => ({
    ...linkStand(uid(req)),
    links: (db.prepare("SELECT * FROM album_links WHERE album_id=? AND expires>? ORDER BY created").all(mijn(req), Date.now()) as LinkRow[])
      .map((l) => ({ id: l.id, gemaakt: l.created, verloopt: l.expires, wachtwoord: !!l.password_hash, geopend: l.opened, laatst: l.last_opened })),
  }));
  /** Het antwoord bevat de link één keer; daarna is hij nergens meer op te vragen (zie ook operations.ts). */
  app.post<Vraag>("/api/albums/:id/links", { schema: { body: linkVraag } }, async (req) => {
    const album = mijn(req); const l = nieuweLink(uid(req), req.body); magDelen(uid(req), `album:${album}`, db.prepare("SELECT name FROM albums WHERE id=?").pluck().get(album) as string);
    db.prepare("INSERT INTO album_links (id, user_id, album_id, token_hash, password_hash, created, expires) VALUES (?,?,?,?,?,?,?)").run(l.id, uid(req), album, l.hash, l.wachtwoord, l.created, l.expires);
    return { id: l.id, url: `${publicBase(req)}/d/album/${l.token}`, verloopt: l.expires };
  });
  app.delete<Vraag>("/api/albums/:id/links/:link", async (req, reply) => {
    const r = db.prepare("DELETE FROM album_links WHERE id=? AND album_id=? AND user_id=?").run(req.params.link, mijn(req), uid(req));
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Deze link is al ingetrokken" });
  });
}

function paginas(app: FastifyInstance) {
  linkPaginas(app);
  type Vraag = { Params: { token: string; id: string }; Querystring: { vanaf?: string } };
  const pad = (req: FastifyRequest<Vraag>) => `/d/album/${req.params.token}`;
  /** Onbekend, verlopen, ingetrokken of uitgezet: overal hetzelfde antwoord. */
  const find = (req: FastifyRequest<Vraag>) => {
    checkRateLimit(`deelalbum:${visitorKey(req.ip)}`, 6000); // een album is al gauw honderden plaatjes
    const l = linksOn() && /^[\w-]{43}$/.test(req.params.token) ? db.prepare("SELECT * FROM album_links WHERE token_hash=?").get(sha(req.params.token)) as LinkRow | undefined : undefined;
    const naam = l && l.expires > Date.now() ? db.prepare("SELECT name FROM albums WHERE id=? AND user_id=?").pluck().get(l.album_id, l.user_id) as string | undefined : undefined;
    if (!l || !linksMag(l.user_id) || naam === undefined || getUser(l.user_id)?.status !== "active") throw fout(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return { link: l, naam };
  };
  const VAN = "FROM photos p JOIN album_photos ap ON ap.photo_id=p.id WHERE ap.album_id=? AND p.user_id=? AND p.deleted_at IS NULL";
  /** Alleen wat in dit album zit en van de eigenaar is. */
  const foto = (req: FastifyRequest<Vraag>, l: LinkRow) => {
    const p = db.prepare(`SELECT p.id, p.sha256, p.path, p.thumb_path, p.mime, p.size, p.filename, p.is_video, p.taken_at ${VAN} AND p.id=?`).get(l.album_id, l.user_id, req.params.id) as (FotoRij & { taken_at: number }) | undefined;
    if (!p) throw fout(404, "Deze foto is er niet meer.");
    return p;
  };
  // De link zelf is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const };

  app.get<Vraag>("/d/album/:token", quiet, async (req, reply) => {
    const { link, naam } = find(req), z = zegIn(reply);
    if (!unlocked(req, link)) return ask(reply);
    const vanaf = Math.max(0, Math.floor(Number(req.query.vanaf)) || 0);
    if (!vanaf && runtime.isLeader() && !fotoBlocked()) {
      db.prepare("UPDATE album_links SET opened=opened+1, last_opened=? WHERE id=?").run(Date.now(), link.id);
      meld(link.user_id, "delen.link", { vertaald: true, titel: vertaalBericht(taalVoor(link.user_id), "Je deellink is geopend"), tekst: naam, link: "fotos", sleutel: `link:${link.id}:${new Date().toISOString().slice(0, 10)}` });
    }
    const aantal = db.prepare(`SELECT COUNT(*) ${VAN}`).pluck().get(link.album_id, link.user_id) as number;
    const rijen = db.prepare(`SELECT p.id, p.is_video, (p.thumb_path IS NOT NULL) AS mini ${VAN} ORDER BY p.taken_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(link.album_id, link.user_id, PER_PAGINA, vanaf) as { id: number; is_video: number; mini: number }[];
    const datum = new Date(link.expires).toLocaleDateString(streek(taalVan(req)), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });
    const verder = [vanaf ? `<a class="knop licht" href="${pad(req)}${vanaf > PER_PAGINA ? `?vanaf=${vanaf - PER_PAGINA}` : ""}">${z("Nieuwere foto's")}</a>` : "", vanaf + PER_PAGINA < aantal ? `<a class="knop licht" href="${pad(req)}?vanaf=${vanaf + PER_PAGINA}">${z("Oudere foto's")}</a>` : ""].join("");
    return html(reply, naam, `<h1>${esc(naam)}</h1><p>${z(aantal === 1 ? "1 foto" : `${aantal} foto's`)}</p>${rijen.length ? `<div class="fotos">${rijen.map((r) => `<a href="${pad(req)}/${r.id}"${r.is_video ? ' class="film"' : ""} aria-label="${z(r.is_video ? "Video openen" : "Foto openen")}">${r.mini ? `<img src="${pad(req)}/${r.id}/mini" alt="" loading="lazy">` : ""}</a>`).join("")}</div>` : `<p>${z("Dit album is nog leeg.")}</p>`}${verder ? `<p class="knoppen">${verder}</p>` : ""}<p class="klein">${z(`Deze link werkt tot ${datum}.`)}</p>`, "album");
  });

  app.get<Vraag>("/d/album/:token/:id", quiet, async (req, reply) => {
    const { link, naam } = find(req), z = zegIn(reply);
    if (!unlocked(req, link)) return reply.redirect(pad(req), 303);
    const p = foto(req, link), buur = (na: boolean) => db.prepare(`SELECT p.id ${VAN} AND (p.taken_at ${na ? "<" : ">"} ? OR (p.taken_at = ? AND p.id ${na ? "<" : ">"} ?)) ORDER BY p.taken_at ${na ? "DESC" : "ASC"}, p.id ${na ? "DESC" : "ASC"} LIMIT 1`).pluck().get(link.album_id, link.user_id, p.taken_at, p.taken_at, p.id) as number | undefined;
    const knop = (id: number | undefined, tekst: string) => (id ? `<a class="knop licht" href="${pad(req)}/${id}">${z(tekst)}</a>` : "");
    return html(reply, naam, `<p class="terug"><a href="${pad(req)}">${esc(naam)}</a></p>${p.is_video ? `<video src="${pad(req)}/${p.id}/video" controls playsinline preload="metadata"></video>` : `<img class="foto" src="${pad(req)}/${p.id}/beeld" alt="">`}<p class="knoppen">${knop(buur(false), "Vorige")}${knop(buur(true), "Volgende")}<a class="knop" href="${pad(req)}/${p.id}/download">${z("Downloaden")}</a></p>`, "album");
  });

  app.post<Vraag & { Body: { wachtwoord?: string } }>("/d/album/:token", { ...quiet, bodyLimit: 4096 }, async (req, reply) => {
    if (!ontgrendel(req, reply, find(req).link, pad(req))) return ask(reply, true);
    return reply.redirect(pad(req), 303);
  });

  app.get<Vraag>("/d/album/:token/:id/:wat", quiet, async (req, reply) => {
    const { link } = find(req), wat = (req.params as { wat?: string }).wat;
    if (!unlocked(req, link)) return reply.redirect(pad(req), 303);
    const p = foto(req, link), naam = path.parse(p.filename).name;
    if (wat === "mini") {
      const b = p.is_video ? (p.thumb_path ? await ensureLocal(p.thumb_path).then((file) => file && { file, mime: "image/webp" }) : null) : await beeld(p, "mini");
      return b ? sendFileRange(req, reply, b.file, b.mime) : reply.code(404).send();
    }
    if (p.is_video ? !["video", "download"].includes(wat!) : !["beeld", "download"].includes(wat!)) throw fout(404, "Deze foto is er niet meer.");
    const b = p.is_video ? await schoneVideo(p).then((file) => file && { file, mime: p.mime }) : await beeld(p, wat === "download" ? "vol" : "groot", { schoon: true });
    if (!b) throw fout(404, "Deze foto is er niet meer.");
    if (wat === "download") reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(p.is_video ? p.filename : `${naam}.jpg`)}`);
    return sendFileRange(req, reply, b.file, b.mime);
  });
}
