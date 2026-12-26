/**
 * Back-ups van andere apps op je telefoon, zoals René Tools (sms, oproepen, instellingen).
 *
 * De Eigen Cloud-app is op Android een plek om in te bewaren (Bewaarplek.java). Een andere app zet zijn back-up daar neer en de app
 * stuurt hem hierheen. Wat hier staat gaat mee naar de andere servers en in de back-up van de cloud, net als Bestanden.
 *
 * De cloud kijkt er niet in: het staat niet bij zoeken, niet bij de assistent en niet bij Bestanden. Hij ziet alleen aan de eerste
 * bytes of de app het zelf versleutelde, zodat het scherm kan waarschuwen als dat niet zo is.
 *
 * De inhoud komt in delen en verandert daarna nooit meer: een nieuwe versie is een nieuw nummer. Weggooien doet de app zelf (die
 * ruimt oude back-ups op). Daarom blijft alles nog 30 dagen terug te halen, ook als iemand met je telefoon de back-ups wist.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { config, paths } from "../config.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { blobWritten, ensureLocal, relData } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { registreerVertrek } from "../vertrek/index.js";
import { getUser, removeUnreferencedFiles } from "../users.js";
import { bewaarDagen, eersteGrens, verlopen } from "../prullenbak.js";
import { fsyncFile, reserveSpace } from "../work.js";

export const APPBACKUPS_FEATURE = "appbackups-v1";
FEATURES.push(APPBACKUPS_FEATURE); // hier en niet in de lijst zelf: daar botst elke nieuwe regel met die van een ander
/** Hoe groot een deel is; het laatste is kleiner. De app gebruikt dezelfde maat (Bewaarplek.DEEL). */
export const DEEL = 4 * 1024 ** 2;
const MAX_BYTES = 20 * 1024 ** 3, MAX_ITEMS = 50_000, PER_KEER = 1000, DAG = 864e5;
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(APPBACKUPS_FEATURE) ? "Je servers worden nog bijgewerkt. Back-ups van andere apps kunnen zodra alle dataservers de nieuwste versie draaien." : null);

interface Rij { id: string; user_id: number; pad: string; grootte: number; delen: number; klaar: number; dicht: number; gewijzigd: number; created: number; updated: number; deleted_at: number | null }
registreerVertrek({ id: "appbackups", naam: "Back-ups van andere apps", tabellen: ["appbackup_delen", "appbackups"], eigen: true });

const uuid = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
const params = object({ id: uuid }, ["id"]), deelParams = object({ id: uuid, n: integer(0, MAX_BYTES / DEEL) }, ["id", "n"]);

/** Eerst de telefoon, dan de mappen en de naam. Geen lege stukken, geen ".." en geen stuurtekens. */
function padVan(invoer: string): string {
  const pad = invoer.normalize("NFC"), stukken = pad.split("/");
  if (stukken.length < 2 || stukken.length > 20 || stukken.some((s) => !s.trim() || s === "." || s === ".." || s.length > 255 || /[\u0000-\u001f\u007f\\]/.test(s))) throw fail(400, "Deze naam kan niet");
  return pad;
}
/** Versleutelde de app het zelf? RTB1 is het archief van René Tools; .crypt14 en .crypt15 zijn van WhatsApp. */
const isDicht = (pad: string, begin: Buffer) => begin.subarray(0, 4).toString("latin1") === "RTB1" || /\.crypt1[2-9]$/.test(pad);

function wis(ids: string[]) {
  const weg: string[] = [];
  db.transaction(() => {
    for (const id of ids) {
      for (const d of db.prepare("SELECT n, path FROM appbackup_delen WHERE item_id = ?").all(id) as { n: number; path: string }[]) {
        weg.push(d.path); db.prepare("DELETE FROM appbackup_delen WHERE item_id = ? AND n = ?").run(id, d.n);
      }
      db.prepare("DELETE FROM appbackups WHERE id = ?").run(id);
    }
  })();
  removeUnreferencedFiles(weg);
}

/** Wat de app 30 dagen of langer (src/prullenbak.ts) geleden opruimde, en wat een week geleden halverwege bleef steken. */
export function purgeAppbackups(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  const weg = verlopen(db.prepare("SELECT id, user_id, deleted_at FROM appbackups WHERE deleted_at < ?").all(eersteGrens(now)) as { id: string; user_id: number; deleted_at: number }[], now);
  wis([...new Set([...weg.map((r) => r.id), ...db.prepare("SELECT id FROM appbackups WHERE klaar = 0 AND updated < ?").pluck().all(now - 7 * DAG) as string[]])]);
}

export function appbackupRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  const zoek = (id: string) => db.prepare("SELECT * FROM appbackups WHERE id = ?").get(id) as Rij | undefined;
  const eigen = (req: FastifyRequest, id: string) => {
    const r = zoek(id);
    if (!r || r.user_id !== uid(req)) throw fail(404, "Deze back-up bestaat niet meer");
    return r;
  };
  const toon = (r: Rij) => ({ id: r.id, pad: r.pad, grootte: r.grootte, delen: r.delen, klaar: !!r.klaar, dicht: !!r.dicht, gewijzigd: r.gewijzigd, weg: r.deleted_at });

  /** Per telefoon: hoeveel, hoe groot, wanneer er voor het laatst iets bij kwam, en hoeveel daarvan leesbaar is. */
  app.get("/api/appbackups", async (req) => ({
    bewaarDagen: bewaarDagen(uid(req)),
    telefoons: db.prepare(`SELECT substr(pad, 1, instr(pad, '/') - 1) AS naam, SUM(deleted_at IS NULL) AS aantal, COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN grootte END), 0) AS bytes,
      COALESCE(SUM(deleted_at IS NULL AND NOT dicht), 0) AS leesbaar, SUM(deleted_at IS NOT NULL) AS weg, COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN grootte END), 0) AS wegBytes, MAX(created) AS laatste
      FROM appbackups WHERE user_id = ? AND klaar = 1 GROUP BY 1 ORDER BY laatste DESC`).all(uid(req)),
  }));

  /** Alles, in stukken: `na` = het laatste nummer dat je al hebt. De app houdt hiermee zijn eigen lijst bij. */
  app.get<{ Querystring: { na?: string } }>("/api/appbackups/items", { schema: { querystring: object({ na: uuid }) } }, async (req) => {
    const rijen = db.prepare("SELECT * FROM appbackups WHERE user_id = ? AND klaar = 1 AND id > ? ORDER BY id LIMIT ?").all(uid(req), req.query.na ?? "", PER_KEER) as Rij[];
    return { items: rijen.map(toon), verder: rijen.length === PER_KEER ? rijen[rijen.length - 1].id : null };
  });

  /** Eén map: de mappen en bestanden die er direct in staan. `weg`: wat de app opruimde en nog terug kan. */
  app.get<{ Querystring: { in: string; weg?: string } }>("/api/appbackups/map", { schema: { querystring: object({ in: { ...string(4000), minLength: 1 }, weg: string(5) }, ["in"]) } }, async (req) => {
    const begin = `${req.query.in.normalize("NFC")}/`, mappen = new Map<string, { naam: string; aantal: number; bytes: number }>(), bestanden: ReturnType<typeof toon>[] = [];
    for (const r of db.prepare(`SELECT * FROM appbackups WHERE user_id = ? AND klaar = 1 AND deleted_at IS ${req.query.weg ? "NOT " : ""}NULL AND substr(pad, 1, ?) = ?`).iterate(uid(req), [...begin].length, begin) as Iterable<Rij>) {
      const rest = r.pad.slice(begin.length), i = rest.indexOf("/");
      if (i < 0 || req.query.weg) { bestanden.push(toon(r)); continue; }
      const m = mappen.get(rest.slice(0, i)) ?? { naam: rest.slice(0, i), aantal: 0, bytes: 0 };
      m.aantal++; m.bytes += r.grootte; mappen.set(m.naam, m);
    }
    bestanden.sort((a, b) => (req.query.weg ? b.weg! - a.weg! : b.gewijzigd - a.gewijzigd));
    return { mappen: [...mappen.values()].sort((a, b) => a.naam.localeCompare(b.naam, "nl")), bestanden: bestanden.slice(0, 500), totaal: bestanden.length, bewaarDagen: bewaarDagen(uid(req)) };
  });

  /** Een nieuw bestand aankondigen, of een bestaand een andere naam geven. Hetzelfde nog eens sturen mag altijd. */
  app.put<{ Params: { id: string }; Body: { pad: string; grootte: number; gewijzigd: number } }>("/api/appbackups/items/:id", {
    schema: { params, body: object({ pad: string(4000), grootte: integer(0, MAX_BYTES), gewijzigd: integer(0) }, ["pad", "grootte", "gewijzigd"]) },
  }, async (req) => {
    const me = uid(req), pad = padVan(req.body.pad), { grootte, gewijzigd } = req.body, oud = zoek(req.params.id), nu = Date.now();
    if (oud && oud.user_id !== me) throw fail(409, "Dit nummer is al in gebruik");
    if (oud) {
      if (oud.grootte !== grootte) throw fail(409, "Een andere inhoud krijgt een nieuw nummer");
      if (oud.pad !== pad || oud.gewijzigd !== gewijzigd) db.prepare("UPDATE appbackups SET pad = ?, gewijzigd = ?, updated = ? WHERE id = ?").run(pad, gewijzigd, nu, oud.id);
      return toon(zoek(oud.id)!);
    }
    if ((db.prepare("SELECT COUNT(*) FROM appbackups WHERE user_id = ?").pluck().get(me) as number) >= MAX_ITEMS) throw fail(400, "Er staan te veel back-ups van andere apps in je cloud. Ruim eerst wat op.");
    reserveSpace(me, grootte)(); // past het niet, dan nu al zeggen en niet na een uur versturen
    const delen = Math.ceil(grootte / DEEL);
    db.prepare("INSERT INTO appbackups (id, user_id, pad, grootte, delen, klaar, dicht, gewijzigd, created, updated) VALUES (?,?,?,?,?,?,0,?,?,?)").run(req.params.id, me, pad, grootte, delen, delen ? 0 : 1, gewijzigd, nu, nu);
    return toon(zoek(req.params.id)!);
  });

  /** Eén deel. De app stuurt de SHA-256 mee, zodat een beschadigd deel niet bewaard wordt. */
  app.put<{ Params: { id: string; n: number }; Body: Buffer }>("/api/appbackups/items/:id/delen/:n", { bodyLimit: DEEL, schema: { params: deelParams } }, async (req) => {
    const r = eigen(req, req.params.id), n = req.params.n, data = req.body;
    if (n >= r.delen) throw fail(400, "Dit deel hoort niet bij het bestand");
    if (!Buffer.isBuffer(data) || data.length !== Math.min(DEEL, r.grootte - n * DEEL)) throw fail(400, "Dit deel is niet compleet");
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    if (req.headers["x-sha256"] !== sha256) throw fail(400, "Dit deel is onderweg beschadigd");
    const er = db.prepare("SELECT sha256, path FROM appbackup_delen WHERE item_id = ? AND n = ?").get(r.id, n) as { sha256: string; path: string } | undefined;
    if (er?.sha256 === sha256) return toon(r);
    if (r.klaar) throw fail(409, "Dit bestand is al klaar");
    const dest = path.join(paths.files, sha256.slice(0, 2), sha256), rel = relData(dest), release = reserveSpace(r.user_id, data.length);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // Deze naam wordt na een stroomstoring vanzelf opgeruimd (cleanUploads van Bestanden).
      const tmp = path.join(config.dataDir, "tmp", `bestand-app-${crypto.randomBytes(8).toString("hex")}`);
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fs.writeFileSync(tmp, data); fs.renameSync(tmp, dest); fsyncFile(dest);
      if (getUser(r.user_id)?.status !== "active") throw fail(401, "Dit account is niet meer actief");
      db.transaction(() => {
        blobWritten(rel);
        db.prepare("INSERT INTO appbackup_delen (item_id, n, user_id, path, size, sha256) VALUES (?,?,?,?,?,?) ON CONFLICT(item_id, n) DO UPDATE SET path = excluded.path, size = excluded.size, sha256 = excluded.sha256")
          .run(r.id, n, r.user_id, rel, data.length, sha256);
        const binnen = db.prepare("SELECT COUNT(*) FROM appbackup_delen WHERE item_id = ?").pluck().get(r.id) as number;
        db.prepare("UPDATE appbackups SET klaar = ?, dicht = ?, updated = ? WHERE id = ?").run(binnen === r.delen ? 1 : 0, n === 0 ? Number(isDicht(r.pad, data)) : zoek(r.id)!.dicht, Date.now(), r.id);
      })();
    } finally { release(); }
    if (er) removeUnreferencedFiles([er.path]);
    return toon(zoek(r.id)!);
  });

  app.get<{ Params: { id: string } }>("/api/appbackups/items/:id/inhoud", { schema: { params } }, async (req, reply) => {
    const r = eigen(req, req.params.id);
    if (!r.klaar) throw fail(409, "Deze back-up is nog niet helemaal binnen");
    const delen = db.prepare("SELECT path FROM appbackup_delen WHERE item_id = ? ORDER BY n").pluck().all(r.id) as string[];
    // Het eerste deel vooraf: ontbreekt de inhoud, dan een gewone foutmelding en geen half bestand.
    if (delen.length && !(await ensureLocal(delen[0]))) throw fail(404, "De inhoud van deze back-up is nu niet beschikbaar");
    async function* lees() {
      for (const p of delen) {
        const hier = await ensureLocal(p);
        if (!hier) throw new Error("Een deel van deze back-up is nu niet beschikbaar");
        yield await fs.promises.readFile(hier);
      }
    }
    // Altijd downloaden, nooit openen: het kan een webpagina uit een andere app zijn.
    return reply.type("application/octet-stream").header("Content-Length", r.grootte).header("X-Content-Type-Options", "nosniff").header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(r.pad.split("/").pop()!).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`).send(Readable.from(lees(), { objectMode: false }));
  });

  /** Opruimen, zoals de app dat vraagt: 30 dagen terug te halen. */
  app.delete<{ Params: { id: string } }>("/api/appbackups/items/:id", { schema: { params } }, async (req) => {
    const r = eigen(req, req.params.id);
    if (!r.klaar) wis([r.id]); else if (!r.deleted_at) db.prepare("UPDATE appbackups SET deleted_at = ?, updated = ? WHERE id = ?").run(Date.now(), Date.now(), r.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/appbackups/items/:id/terugzetten", { schema: { params } }, async (req) => {
    const r = eigen(req, req.params.id);
    db.prepare("UPDATE appbackups SET deleted_at = NULL, updated = ? WHERE id = ?").run(Date.now(), r.id);
    return toon(zoek(r.id)!);
  });
  /** Definitief: alles van één telefoon, of alleen wat al opgeruimd was. */
  app.post<{ Body: { telefoon: string; alles: boolean } }>("/api/appbackups/wissen", { schema: { body: object({ telefoon: { ...string(255), minLength: 1 }, alles: { type: "boolean" } }, ["telefoon", "alles"]) } }, async (req) => {
    const begin = `${req.body.telefoon.normalize("NFC")}/`;
    const ids = db.prepare(`SELECT id FROM appbackups WHERE user_id = ? AND substr(pad, 1, ?) = ?${req.body.alles ? "" : " AND deleted_at IS NOT NULL"}`).pluck().all(uid(req), [...begin].length, begin) as string[];
    wis(ids);
    return { ok: true, aantal: ids.length };
  });
}
