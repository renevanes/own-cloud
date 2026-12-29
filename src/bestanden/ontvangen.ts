/**
 * Bestanden ontvangen: een link waarmee iemand zonder account iets in één map kan zetten, en verder niets.
 *
 * De bezoeker ziet van wie de link is en hoe de map heet, nooit wat erin zit, ook niet als iets er al stond. Niets wordt
 * overschreven. De link verloopt altijd en heeft een maximum aan ruimte en aantal, zodat niemand je cloud kan vullen.
 * Net als bij delen: links staan uit tot de eigenaar van de cloud ze aanzet, en we bewaren alleen de hash (linkslot.ts).
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { spoolUpload } from "../work.js";
import { esc, html, linkPaginas, linksMag, linkStand, linkVraag, nieuweLink, sha, size, zegIn } from "./linkslot.js";
import { addFile, childByName, cleanName, createFolder, uploadDir } from "./store.js";
import { magDelen } from "../gezin/kinderen.js";
import { publicBase } from "../adres.js";
import { linksOn } from "./linksaan.js";
import { blocked, fail, getFile, type FileRow } from "./basis.js";

export const ONTVANG_FEATURE = "ontvangen-v1";
const GB = 1e9, RUIMTE = [1, 5, 20], MAX_AANTAL = 1000;
export const ontvangBlocked = () => blocked() ?? (runtime.featureMissing(ONTVANG_FEATURE) ? "Je servers worden nog bijgewerkt. Bestanden ontvangen kan zodra alle dataservers de nieuwste versie draaien." : null);

interface LinkRow { id: string; user_id: number; file_id: number; created: number; expires: number; max_bytes: number; bytes: number; aantal: number; laatst: number | null }

export function ontvangRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : ontvangBlocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  type Vraag = { Params: { id: string; link: string }; Body: { dagen?: number; gb?: number } };
  const mijn = (req: FastifyRequest<Vraag>) => {
    const f = getFile(Number(req.params.id));
    if (!f || f.user_id !== uid(req) || f.deleted_at) throw fail(404, "Dit bestaat niet meer, of je bent niet de eigenaar");
    if (!f.is_folder) throw fail(400, "Bestanden ontvangen kan alleen in een map");
    return f;
  };
  app.get<Vraag>("/api/bestanden/:id/ontvangen", async (req) => ({
    ...linkStand(uid(req)),
    links: (db.prepare("SELECT * FROM ontvang_links WHERE file_id=? AND expires>? ORDER BY created").all(mijn(req).id, Date.now()) as LinkRow[])
      .map((l) => ({ id: l.id, verloopt: l.expires, aantal: l.aantal, grootte: l.bytes, max: l.max_bytes, laatst: l.laatst })),
  }));
  /** Het antwoord bevat de link één keer; daarna is hij nergens meer op te vragen (zie ook operations.ts). */
  app.post<Vraag>("/api/bestanden/:id/ontvangen", { schema: { body: object({ dagen: linkVraag.properties.dagen, gb: integer(1, RUIMTE.at(-1)!) }) } }, async (req) => {
    const f = mijn(req); const l = nieuweLink(uid(req), { dagen: req.body.dagen }); magDelen(uid(req), `ontvangen:${f.id}`, f.name);
    db.prepare("INSERT INTO ontvang_links (id, user_id, file_id, token_hash, created, expires, max_bytes) VALUES (?,?,?,?,?,?,?)").run(l.id, uid(req), f.id, l.hash, l.created, l.expires, (req.body.gb ?? RUIMTE[1]) * GB);
    return { id: l.id, url: `${publicBase(req)}/d/ontvang/${l.token}`, verloopt: l.expires };
  });
  app.delete<Vraag>("/api/bestanden/:id/ontvangen/:link", async (req, reply) => {
    const r = db.prepare("DELETE FROM ontvang_links WHERE id=? AND file_id=? AND user_id=?").run(req.params.link, mijn(req).id, uid(req));
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Deze link is al ingetrokken" });
  });
}

// ───────── De pagina voor wie iets stuurt ─────────

/** De map van deze afzender in de map van de link. Lukt dat niet (er staat een bestand met die naam), dan gewoon in de map zelf. */
function mapVan(root: FileRow, van: string): FileRow {
  if (!van) return root;
  try {
    const naam = cleanName(van), er = childByName(root.user_id, root.id, naam);
    return er ? (er.is_folder ? er : root) : createFolder(root.user_id, root.id, naam);
  } catch { return root; }
}

export async function ontvangPaginas(app: FastifyInstance) {
  linkPaginas(app);
  type Vraag = { Params: { token: string } };
  /** Onbekend, verlopen, ingetrokken of uitgezet: overal hetzelfde antwoord. */
  const find = (req: FastifyRequest<Vraag>) => {
    const l = linksOn() && /^[\w-]{43}$/.test(req.params.token) ? db.prepare("SELECT * FROM ontvang_links WHERE token_hash=?").get(sha(req.params.token)) as LinkRow | undefined : undefined;
    const root = l && l.expires > Date.now() ? getFile(l.file_id) : undefined;
    if (!l || !linksMag(l.user_id) || !root || root.deleted_at || !root.is_folder || root.user_id !== l.user_id || getUser(l.user_id)?.status !== "active") throw fail(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return { link: l, root };
  };
  const VOL = "Via deze link past er niets meer bij. Laat het weten aan degene die hem stuurde.";
  const past = (l: LinkRow) => Math.max(0, l.max_bytes - l.bytes);
  // De link zelf is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const };

  app.get<Vraag>("/d/ontvang/:token", quiet, async (req, reply) => {
    checkRateLimit(`ontvang:${visitorKey(req.ip)}`, 600);
    const { link, root } = find(req), z = zegIn(reply), naam = esc(getUser(link.user_id)!.name);
    const datum = new Date(link.expires).toLocaleDateString(streek(taalVan(req)), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });
    const kop = `<h1>${z("Bestanden sturen")}</h1><p>${z("Je stuurt dit naar")} <b>${naam}</b>. ${z("Het komt in de map")} <b>${esc(root.name)}</b>. ${z("Je ziet zelf niet wat er al in die map staat.")}</p>`;
    if (!past(link) || link.aantal >= MAX_AANTAL) return html(reply, z("Bestanden sturen"), `${kop}<p class="fout">${z(VOL)}</p>`);
    return html(reply, z("Bestanden sturen"), `${kop}<form method="post" enctype="multipart/form-data" data-past="${past(link)}">
      <label>${z("Je naam (mag leeg blijven)")}<input name="van" maxlength="60" autocomplete="name"></label>
      <label>${z("Kies bestanden")}<input type="file" name="bestand" multiple required></label>
      <button>${z("Versturen")}</button></form><ul id="stand" aria-live="polite" hidden></ul><p id="klaar" role="status" hidden></p>
      <p class="klein">${z(`Er past nog ${size(past(link))} bij.`)} ${z(`Deze link werkt tot ${datum}.`)}</p>`, "", "/ontvang.js");
  });

  /** Eén of meer bestanden. De pagina stuurt ze met een script één voor één; zonder script komt alles in één keer. */
  app.post<Vraag>("/d/ontvang/:token", quiet, async (req, reply) => {
    const json = /json/.test(req.headers.accept ?? ""), z = zegIn(reply);
    try {
      const aantal = await ontvang(req);
      if (json) return reply.send({ ok: true, aantal });
      return html(reply, z("Gelukt"), `<h1>${z("Gelukt")}</h1><p>${z(aantal === 1 ? "Je bestand is aangekomen." : `Je ${aantal} bestanden zijn aangekomen.`)}</p><p class="knoppen"><a class="knop licht" href="/d/ontvang/${req.params.token}">${z("Nog iets sturen")}</a></p>`);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 500;
      // Hoe vol de cloud van een ander is, gaat de bezoeker niets aan.
      const fout = code === 507 ? fail(413, "Er is nu niet genoeg ruimte. Laat het weten aan degene die je de link stuurde.") : e as Error;
      if (!json) throw fout;
      if (code >= 500 && code !== 507) console.error(e);
      return reply.code(code === 507 ? 413 : code).send({ error: z(code >= 500 && code !== 507 ? "Er ging iets mis. Probeer het later opnieuw." : fout.message) });
    }
  });

  async function ontvang(req: FastifyRequest<Vraag>): Promise<number> {
    checkRateLimit(`ontvangen:${visitorKey(req.ip)}`, 1200);
    find(req);
    if (ontvangBlocked() || !runtime.isLeader()) throw fail(503, "Even geduld, dit kan zo weer. Probeer het over een paar minuten opnieuw.");
    if (!req.isMultipart()) throw fail(400, "Kies eerst een bestand");
    const dir = uploadDir();
    let aantal = 0, van = "";
    try {
      for await (const part of req.parts({ limits: { fields: 5, fieldSize: 1000 } })) {
        if (part.type === "field") { if (part.fieldname === "van") van = String(part.value ?? "").replace(/[/\\\p{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60); continue; }
        if (!part.filename) { part.file.resume(); continue; }
        const naam = cleanName(path.basename(part.filename)), tmp = path.join(dir, String(aantal)), nu = find(req).link;
        if (!past(nu) || nu.aantal >= MAX_AANTAL) throw fail(413, VOL);
        const { size: bytes, sha256, release } = await spoolUpload(part.file, tmp, nu.user_id, { maximum: past(nu), rij: "ontvangen", teGroot: VOL });
        try {
          const { link, root } = find(req); // een groot bestand duurt lang: werkt de link nog?
          // Meetellen en neerzetten horen bij elkaar, ook als er meer tegelijk binnenkomt.
          const erbij = db.prepare("UPDATE ontvang_links SET bytes=bytes+?, aantal=aantal+1, laatst=? WHERE id=? AND bytes+?<=max_bytes AND aantal<?").run(bytes, Date.now(), link.id, bytes, MAX_AANTAL);
          if (!erbij.changes) throw fail(413, VOL);
          const map = mapVan(root, van);
          try { addFile(tmp, { owner: link.user_id, parent: map.id, name: naam, size: bytes, sha256, buiten: true }); }
          catch (e) { db.prepare("UPDATE ontvang_links SET bytes=bytes-?, aantal=aantal-1 WHERE id=?").run(bytes, link.id); throw e; }
          aantal++;
          meld(link.user_id, "delen.ontvangen", { vertaald: true, titel: vertaalBericht(taalVoor(link.user_id), "Er zijn bestanden voor je binnengekomen"), tekst: van ? `${root.name} · ${van}` : root.name, link: `bestanden/${map.id}`, sleutel: `ontvang:${link.id}:${van}:${new Date().toISOString().slice(0, 13)}` });
        } finally { release(); }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    if (!aantal) throw fail(400, "Kies eerst een bestand");
    // Pas "gelukt" zeggen als er een tweede kopie is. Opnieuw sturen kan altijd: hetzelfde bestand komt er geen twee keer in.
    for (const tot = Date.now() + 25_000; !(await runtime.waitDurable());) {
      if (Date.now() >= tot) throw fail(503, "Je bestanden zijn nog niet veilig bewaard. Stuur ze zo nog een keer.");
      await new Promise((r) => setTimeout(r, 500));
    }
    return aantal;
  }
}
