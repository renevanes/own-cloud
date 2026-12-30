/**
 * Wat het programma op je computer aan de cloud vraagt, op /dav/computer/. Alles gaat op nummer, niet op naam: hernoemt iemand
 * intussen een map, dan komt een bestand toch goed terecht.
 *
 * Twee regels waar het programma op rekent:
 *  - Niets wordt overschreven of weggegooid wat het programma niet kende. Het stuurt mee wat er volgens hem stond; is dat anders, dan 409.
 *  - Weggooien is de prullenbak en vervangen bewaart de vorige versie, net als in de app.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { blocked, fail, getFile, type FileRow } from "../bestanden/basis.js";
import { access, kijktMee, sharedWith } from "../bestanden/delen.js";
import { addFile, change, childByName, cleanName, createFolder, trash, uploadDir } from "../bestanden/store.js";
import { gezien } from "../bestanden/gezien.js";
import { sendContent } from "../bestanden/stuur.js";
import { db } from "../db.js";
import { bestandErbij } from "../delen/erbij.js";
import { alsProgramma } from "../ineens/door.js";
import { tegengehouden } from "../ineens/index.js";
import { regels } from "../inlogregels.js";
import { magDaarheen } from "../kluis/plek.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { noteer } from "../security/logboek.js";
import { standVan } from "../stand.js";
import { getUser } from "../users.js";
import { spoolUpload } from "../work.js";
import { computersDicht, FASEN, hoorVan, koppelLos, wieVraagt, type Computer, type Stand } from "./basis.js";
import { boomVan, laatsteNummer, rij, vingerVan, VAKKEN, wortelVan } from "./boom.js";
import { wisselIn } from "./koppelen.js";
import { begin, gooiWeg, rondAf, vind, vulAan } from "./stukken.js";

declare module "fastify" { interface FastifyRequest { computer?: Computer } }
const SHA = "^[\\da-f]{64}$", nummer = integer(1), map = integer(0);

export async function computerDavRoutes(app: FastifyInstance) {
  // Bestanden komen als stroom binnen en gaan rechtstreeks naar schijf; al het andere is JSON.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 256 * 1024 }, (_req, tekst, klaar) => { try { klaar(null, JSON.parse(String(tekst) || "{}")); } catch { klaar(fail(400, "Ongeldig verzoek")); } });
  app.addContentTypeParser("application/octet-stream", (_req, stroom, klaar) => klaar(null, stroom));
  app.setErrorHandler((err, _req, reply) => {
    const e = err as Error & { statusCode?: number; rij?: unknown; tot?: number }, code = e.statusCode ?? 500;
    if (code >= 500 && code !== 507) console.error(err);
    return reply.code(code).send({ error: code >= 500 && code !== 507 ? "Er ging iets mis aan onze kant" : e.message, ...(e.rij ? { rij: e.rij } : {}), ...(e.tot !== undefined ? { tot: e.tot } : {}) });
  });
  app.addHook("onSend", async (_req, reply, inhoud) => { reply.header("Cache-Control", "no-store"); return inhoud; });

  app.post<{ Body: { code: string; geheim: string } }>("/dav/computer/koppel", { schema: { body: object({ code: string(100), geheim: string(200) }, ["code", "geheim"]) } }, async (req) => {
    checkRateLimit(`computer-koppel:${visitorKey(req.ip)}`, 60);
    const dicht = computersDicht(); if (dicht) throw fail(503, dicht);
    return wisselIn(req.body.code, req.body.geheim, { ip: req.ip, ua: req.headers["user-agent"] });
  });

  await app.register(async (s) => {
    s.addHook("onRequest", async (req) => { const c = wieVraagt(req); if (!c) throw fail(401, "Deze computer is niet meer gekoppeld. Koppel hem opnieuw."); req.computer = c;
      if (!regels.rechten.programma(c.user_id, ["bestanden"]).length) throw fail(403, "Bestanden op je computer bijhouden staat voor jou uit. De eigenaar van de cloud kan dat veranderen."); });
    const kijkt = (req: FastifyRequest) => ["GET", "HEAD"].includes(req.method) || /\/(?:stand|boom)$/.test(req.routeOptions.url ?? "");
    s.addHook("preHandler", async (req, reply) => { const why = kijkt(req) ? null : blocked(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); const stop = kijkt(req) ? null : tegengehouden(ik(req)); if (stop) return reply.code(423).send({ error: stop, rem: true }); });
    s.addHook("preHandler", (req, _reply, klaar) => { const c = req.computer!; alsProgramma({ soort: "computer", id: c.id, naam: c.naam, user: c.user_id }, klaar); });
    const ik = (req: FastifyRequest) => req.computer!.user_id;
    const mag = (req: FastifyRequest, id: number, wat: "lezen" | "write" | "beheer") => {
      const a = access(id, ik(req));
      if (!a || a.file.deleted_at) throw fail(404, "Dit bestand of deze map bestaat niet meer");
      if (wat !== "lezen" && !a[wat]) throw fail(403, "Je mag hier alleen kijken");
      return a.file;
    };
    const doel = (req: FastifyRequest, id: number) => { const f = id ? mag(req, id, "write") : null; if (f && !f.is_folder) throw fail(404, "Deze map bestaat niet meer"); return { eigenaar: f?.user_id ?? ik(req), map: f?.id ?? null }; };
    const anders = (f: FileRow | undefined, message = "Dit is intussen veranderd in je cloud") => Object.assign(fail(409, message), f ? { rij: rij(f) } : {});

    /** Elke paar seconden: hoe staat het ervoor, en is er iets veranderd? */
    s.post<{ Body: Stand & { versie: string } }>("/dav/computer/stand", {
      schema: { body: object({ fase: { enum: [...FASEN] }, bestanden: integer(0), bezig: integer(0), mislukt: integer(0), mappen: list(string(240), 50), versie: string(20) }, ["fase", "bestanden", "bezig", "mislukt", "mappen", "versie"]) },
    }, async (req) => {
      const { versie, ...stand } = req.body, u = getUser(ik(req))!; hoorVan(req.computer!, stand, versie);
      return { bestanden: standVan(u.id).bestanden, naam: req.computer!.naam, wie: u.address || u.name };
    });
    /** De mappen waaruit iemand op zijn computer kiest. */
    s.get<{ Querystring: { in?: number } }>("/dav/computer/mappen", { schema: { querystring: object({ in: map }) } }, async (req) => {
      const w = wortelVan(ik(req), req.query.in ?? 0); if (!w) throw fail(404, "Deze map bestaat niet meer");
      const mappen = db.prepare("SELECT f.id, f.name AS naam, EXISTS (SELECT 1 FROM files k WHERE k.parent_id = f.id AND k.is_folder = 1 AND k.deleted_at IS NULL) AS dieper FROM files f WHERE f.user_id = ? AND COALESCE(f.parent_id, 0) = ? AND f.is_folder = 1 AND f.deleted_at IS NULL ORDER BY f.name COLLATE NOCASE, f.id").all(w.eigenaar, req.query.in ?? 0) as { id: number; naam: string; dieper: number }[];
      return { naam: w.naam, mappen: mappen.map((m) => ({ ...m, dieper: !!m.dieper })), gedeeld: req.query.in ? [] : sharedWith(ik(req), "accepted").filter((f) => f.is_folder).map((f) => ({ id: f.id, naam: f.name, van: getUser(f.user_id)?.name ?? "", schrijven: f.role === "write" })) };
    });
    s.post<{ Body: { map: number; vingers: string[] } }>("/dav/computer/boom", { schema: { body: object({ map, vingers: list(string(16), VAKKEN) }, ["map", "vingers"]) } }, async (req, reply) => {
      const w = wortelVan(ik(req), req.body.map); if (!w) throw fail(404, "Deze map staat niet meer in je cloud, of wordt niet meer met je gedeeld");
      const b = await boomVan(ik(req), w.eigenaar, req.body.map), laatste = laatsteNummer();
      const stukjes = function* () {
        yield `{"stand":${JSON.stringify(b.stand)},"laatste":${laatste},"schrijven":${w.schrijven},"naam":${JSON.stringify(w.naam)},"aantal":${b.aantal},"vakken":{`;
        let eerste = true;
        for (let i = 0; i < VAKKEN; i++) if (b.vingers[i] !== req.body.vingers[i]) { yield `${eerste ? "" : ","}"${i}":${JSON.stringify({ vinger: b.vingers[i], rijen: b.rijen[i] })}`; eerste = false; }
        yield "}}";
      };
      return reply.type("application/json; charset=utf-8").send(Readable.from(stukjes()));
    });

    /** De inhoud. `sha` = wat het programma verwacht: is het intussen een ander bestand, dan plakt het nooit twee helften aan elkaar. */
    s.get<{ Params: { id: number }; Querystring: { sha: string } }>("/dav/computer/inhoud/:id", { schema: { params: object({ id: nummer }), querystring: object({ sha: { type: "string", pattern: SHA } }, ["sha"]) } }, async (req, reply) => {
      const f = mag(req, req.params.id, "lezen");
      if (f.is_folder || f.sha256 !== req.query.sha) throw anders(f);
      gezien(f, { mens: ik(req) }, true); return sendContent(req, reply, f, true);
    });

    // ───────── Van de computer naar de cloud ─────────

    s.post<{ Body: { map: number; grootte: number } }>("/dav/computer/stuk", { schema: { body: object({ map, grootte: integer(0) }, ["map", "grootte"]) } }, async (req) => ({ id: begin(req.computer!.id, doel(req, req.body.map).eigenaar, req.body.grootte) }));
    s.get<{ Params: { id: string } }>("/dav/computer/stuk/:id", async (req) => ({ tot: vind(req.params.id, req.computer!.id).tot }));
    s.put<{ Params: { id: string }; Querystring: { vanaf: number } }>("/dav/computer/stuk/:id", { schema: { querystring: object({ vanaf: integer(0) }, ["vanaf"]) } }, async (req) => ({ tot: await vulAan(req.params.id, req.computer!.id, req.query.vanaf, req.body instanceof Readable ? req.body : Readable.from([])) }));

    interface Zet { sha: string; datum: number; stuk?: string }
    const ZET = { sha: { type: "string", pattern: SHA }, datum: integer(0), stuk: string(36) };
    /** Haalt de inhoud binnen, kijkt of die heel is, en doet dan `klaar` met het bestand op schijf en het kenmerk dat we zelf uitrekenden: daarvan maken we de plek. */
    async function ontvang(req: FastifyRequest, q: Zet, eigenaar: number, klaar: (tmp: string, size: number, sha256: string) => FileRow) {
      if (q.stuk) {
        const r = rondAf(q.stuk, req.computer!.id);
        try { if (r.sha256 !== q.sha) throw fail(422, "Het bestand kwam niet heel aan"); return klaar(r.bestand, r.grootte, r.sha256); } finally { gooiWeg(q.stuk); }
      }
      const dir = uploadDir();
      try {
        const tmp = path.join(dir, "0"), r = await spoolUpload(req.body instanceof Readable ? req.body : Readable.from([]), tmp, eigenaar, { rij: "computers" });
        try { if (r.sha256 !== q.sha) throw fail(422, "Het bestand kwam niet heel aan"); return klaar(tmp, r.size, r.sha256); } finally { r.release(); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    s.put<{ Querystring: Zet & { map: number; naam: string } }>("/dav/computer/nieuw", { schema: { querystring: object({ ...ZET, map, naam: string(240) }, ["sha", "datum", "map", "naam"]) } }, async (req) => {
      const q = req.query, naam = cleanName(q.naam), plek = doel(req, q.map), er = childByName(plek.eigenaar, plek.map, naam);
      if (er && (er.is_folder || er.sha256 !== q.sha)) throw anders(er, "Er staat hier al iets met deze naam");
      return { rij: rij(await ontvang(req, q, plek.eigenaar, (tmp, size, sha256) => {
        // Een groot bestand duurt lang: mag het nog steeds, en is de naam nog vrij?
        const nu = doel(req, q.map), intussen = childByName(nu.eigenaar, nu.map, naam);
        if (intussen && (intussen.is_folder || intussen.sha256 !== q.sha)) throw anders(intussen, "Er staat hier al iets met deze naam");
        const r = addFile(tmp, { owner: nu.eigenaar, parent: nu.map, name: naam, size, sha256, updated: q.datum });
        if (!r.duplicate) bestandErbij(r.file.id, ik(req));
        return r.file;
      })) };
    });
    s.put<{ Params: { id: number }; Querystring: Zet & { was: string } }>("/dav/computer/inhoud/:id", { schema: { params: object({ id: nummer }), querystring: object({ ...ZET, was: { type: "string", pattern: SHA } }, ["sha", "datum", "was"]) } }, async (req) => {
      const q = req.query, kijk = () => { const f = mag(req, req.params.id, "write"); if (f.is_folder || (f.sha256 !== q.was && f.sha256 !== q.sha)) throw anders(f); return f; }, f = kijk();
      if (f.sha256 === q.sha) return { rij: rij(f) }; // het vorige antwoord kwam niet aan
      return { rij: rij(await ontvang(req, q, f.user_id, (tmp, size, sha256) => { const nu = kijk(); return addFile(tmp, { owner: nu.user_id, parent: nu.parent_id, name: nu.name, size, sha256, updated: q.datum }, true).file; })) };
    });

    s.post<{ Body: { map: number; naam: string } }>("/dav/computer/map", { schema: { body: object({ map, naam: string(240) }, ["map", "naam"]) } }, async (req) => {
      const plek = doel(req, req.body.map), naam = cleanName(req.body.naam), er = childByName(plek.eigenaar, plek.map, naam);
      if (er && !er.is_folder) throw anders(er, "Er staat hier al iets met deze naam");
      return { rij: rij(er ?? createFolder(plek.eigenaar, plek.map, naam)) };
    });
    s.post<{ Body: { id: number; map: number; naam: string } }>("/dav/computer/verplaats", { schema: { body: object({ id: nummer, map, naam: string(240) }, ["id", "map", "naam"]) } }, async (req) => {
      const f = mag(req, req.body.id, "beheer"), plek = doel(req, req.body.map), naam = cleanName(req.body.naam);
      if (plek.eigenaar !== f.user_id) throw fail(422, "Dit kan niet naar een map van een ander");
      const er = childByName(f.user_id, plek.map, naam); if (er && er.id !== f.id) throw anders(er, "Er staat hier al iets met deze naam");
      magDaarheen(f.user_id, f.id, plek.map, kijktMee);
      const r = change(f, { parent: plek.map, name: naam }); if (plek.map !== f.parent_id) bestandErbij(r.id, ik(req), f.parent_id);
      return { rij: rij(r) };
    });
    /** `was`: de inhoud van het bestand, of het kenmerk van alles wat in de map zit (vingerVan). Alles gaat naar de prullenbak. */
    s.post<{ Body: { id: number; was: string } }>("/dav/computer/weg", { schema: { body: object({ id: nummer, was: string(64) }, ["id", "was"]) } }, async (req) => {
      const er = getFile(req.body.id); if (!er || er.deleted_at) return { ok: true };
      const f = mag(req, er.id, "beheer"); if ((f.is_folder ? vingerVan(f.id) : f.sha256) !== req.body.was) throw anders(f);
      trash(f); return { ok: true };
    });

    s.delete("/dav/computer/koppel", async (req) => { koppelLos(req.computer!); noteer(ik(req), "app-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: `Computer ${req.computer!.naam}` }); return { ok: true }; });
  });
}
