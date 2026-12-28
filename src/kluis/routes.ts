/**
 * Kluis: bestanden en notities die alleen op je eigen apparaten opengaan.
 *
 * Alles wordt op het apparaat versleuteld (web/kluis/geheim.js, daar staat ook de opzet). Deze kant bewaart alleen
 * onleesbare gegevens en kan ze niet openen: ook de naam, de soort en het laatste wijzigmoment staan in de versleutelde kop.
 * Wat de server wel ziet: hoeveel items er zijn, hoe groot ze zijn en wanneer er iets binnenkwam.
 *
 * De inhoud van een bestand komt in delen. Elk deel staat op schijf onder zijn eigen SHA-256, net als Bestanden, zodat de
 * back-up en het kopiëren naar andere servers vanzelf goed gaan.
 */
import "./onderdelen.js";
import { bronRoutes } from "./bron.js";
import { uitRoutes } from "./uit.js";
import { plekRoutes } from "./plekRoutes.js";
import { toolsBackupRoutes } from "./toolsbackup.js";
import { bewaarPlekken } from "./plek.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { config, paths } from "../config.js";
import { passwordHashOf, requireAuth, uid, verifyPassword } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { blobWritten, ensureLocal, relData } from "../blobs.js";
import { onderdelenAan } from "../gebruik/index.js";
import { runtime } from "../cluster/runtime.js";
import { secondFactor } from "../security/account.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, removeUnreferencedFiles } from "../users.js";
import { bewaarDagen, eersteGrens, verlopen } from "../prullenbak.js";
import { fsyncFile, reserveSpace } from "../work.js";

export const KLUIS_FEATURE = "kluis-v1";
/** 2 MB plus het echtheidskenmerk van 16 bytes (web/kluis/geheim.js: DEEL). */
const MAX_PART = 2 * 1024 ** 2 + 16, MAX_PARTS = 500, MAX_HEAD = 200_000, MAX_ITEMS = 5000, PAGE_BYTES = 2_000_000, MAX_VEEL = 4_000_000, DAY = 864e5;
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(KLUIS_FEATURE) ? "Je servers worden nog bijgewerkt. De kluis kan zodra alle dataservers de nieuwste versie draaien." : null);

interface VaultRow { user_id: number; id: string; sleutels: string; bewijs: string; versie: number }
interface Kop { kop: string; versie: number; delen: number }
interface ItemRow { id: string; user_id: number; kop: string; versie: number; delen: number; klaar: number; created: number; updated: number; deleted_at: number | null }

const b64 = (maxLength: number, minLength = 1) => ({ type: "string", minLength, maxLength, pattern: "^[A-Za-z0-9_-]+$" });
const uuid = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
// Precies deze velden: zo kan er nooit per ongeluk iets leesbaars, zoals een wachtwoord, worden bewaard.
const keys = object({ v: { enum: [1] }, rondes: integer(600_000, 10_000_000), zout: b64(64, 20), wachtwoord: b64(200, 80), herstel: b64(200, 80),
  // Fysieke sleutels of passkeys (web/kluis/geheim.js). alleen = met het wachtwoord gaat de kluis niet meer open.
  fysiek: { type: "array", maxItems: 5, items: object({ id: b64(1400, 16), sinds: integer(0), dicht: b64(200, 80) }, ["id", "sinds", "dicht"]) }, alleen: { type: "boolean" },
}, ["v", "rondes", "zout", "wachtwoord", "herstel"]);
const params = object({ id: uuid }, ["id"]), partParams = object({ id: uuid, n: integer(0, MAX_PARTS - 1) }, ["id", "n"]);
const sha = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");

const vaultOf = (user: number) => db.prepare("SELECT * FROM kluizen WHERE user_id = ?").get(user) as VaultRow | undefined;

/** Definitief weg. In de back-upopslag blijft de (versleutelde) inhoud nog bewaard zolang de tijdmachine terug kan. */
function destroy(ids: string[]) {
  const gone: string[] = [];
  db.transaction(() => {
    for (const id of ids) {
      for (const p of db.prepare("SELECT n, path FROM kluis_delen WHERE item_id = ?").all(id) as { n: number; path: string }[]) {
        gone.push(p.path); db.prepare("DELETE FROM kluis_delen WHERE item_id = ? AND n = ?").run(id, p.n);
      }
      db.prepare("DELETE FROM kluis_items WHERE id = ?").run(id);
    }
  })();
  removeUnreferencedFiles(gone);
}

/** Prullenbak na 30 dagen of langer (src/prullenbak.ts), en bestanden waarvan het uploaden een dag geleden bleef steken. */
export function purgeKluis(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  const weg = verlopen(db.prepare("SELECT id, user_id, deleted_at FROM kluis_items WHERE deleted_at < ?").all(eersteGrens(now)) as { id: string; user_id: number; deleted_at: number }[], now);
  destroy([...new Set([...weg.map((r) => r.id), ...db.prepare("SELECT id FROM kluis_items WHERE klaar = 0 AND updated < ?").pluck().all(now - DAY) as string[]])]);
}

export function kluisRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  const vault = (req: FastifyRequest) => { const v = vaultOf(uid(req)); if (!v) throw fail(404, "Je hebt nog geen kluis"); return v; };
  const find = (id: string) => db.prepare("SELECT * FROM kluis_items WHERE id = ?").get(id) as ItemRow | undefined;
  const own = (req: FastifyRequest, id: string) => {
    const i = find(id);
    if (!i || i.user_id !== uid(req)) throw fail(404, "Dit staat niet meer in je kluis");
    return i;
  };
  const stamp = (i: ItemRow) => ({ id: i.id, versie: i.versie, klaar: !!i.klaar, weg: i.deleted_at });

  // ───────── De kluis zelf ─────────

  app.get("/api/kluis", async (req) => {
    const v = vaultOf(uid(req));
    return v ? { bestaat: true, id: v.id, versie: v.versie, sleutels: JSON.parse(v.sleutels), onderdelen: onderdelenAan(uid(req)) } : { bestaat: false };
  });
  app.post<{ Body: { id: string; sleutels: object; bewijs: string } }>("/api/kluis", { schema: { body: object({ id: uuid, sleutels: keys, bewijs: b64(64, 43) }, ["id", "sleutels", "bewijs"]) } }, async (req) => {
    const { id, sleutels, bewijs } = req.body, there = vaultOf(uid(req)), now = Date.now();
    if (there && (there.id !== id || there.bewijs !== sha(bewijs))) throw fail(409, "Je hebt al een kluis");
    if (!there) db.prepare("INSERT INTO kluizen (user_id, id, sleutels, bewijs, versie, created, updated) VALUES (?,?,?,?,1,?,?)").run(uid(req), id, JSON.stringify(sleutels), sha(bewijs), now, now);
    return { ok: true, versie: 1 };
  });
  /** Nieuw wachtwoord of nieuwe herstelcode. Alleen wie de kluis open heeft kent het bewijs; ingelogd zijn is niet genoeg. */
  app.put<{ Body: { sleutels: object; bewijs: string; versie: number } }>("/api/kluis/sleutels", {
    schema: { body: object({ sleutels: keys, bewijs: b64(64, 43), versie: integer(2) }, ["sleutels", "bewijs", "versie"]) },
  }, async (req) => {
    const v = vault(req), { bewijs, versie } = req.body, sleutels = JSON.stringify(req.body.sleutels);
    checkRateLimit(`kluis:${uid(req)}`, 30);
    if (!crypto.timingSafeEqual(Buffer.from(sha(bewijs)), Buffer.from(v.bewijs))) throw fail(403, "Open eerst je kluis");
    if (v.versie === versie && v.sleutels === sleutels) return { ok: true, versie };
    if (v.versie !== versie - 1) throw fail(409, "Het wachtwoord van je kluis is intussen ergens anders gewijzigd. Open de kluis opnieuw.");
    db.prepare("UPDATE kluizen SET sleutels = ?, versie = ?, updated = ? WHERE user_id = ?").run(sleutels, versie, Date.now(), v.user_id);
    return { ok: true, versie };
  });
  /** Wachtwoord én herstelcode kwijt: de kluis met alles erin weg, met het wachtwoord van je cloud. */
  app.post<{ Body: { wachtwoord: string; code?: string } }>("/api/kluis/verwijderen", { schema: { body: object({ wachtwoord: string(1024), code: string(100) }, ["wachtwoord"]) } }, async (req) => {
    checkRateLimit(`kluis-weg:${uid(req)}`, 10);
    const me = uid(req), stored = passwordHashOf(me);
    if (!stored || !verifyPassword(req.body.wachtwoord, stored)) throw fail(400, "Het wachtwoord van je cloud klopt niet");
    vault(req);
    if (!secondFactor(me, req.body.code ?? "")) throw fail(400, "Vul een geldige tweede inlogcode in");
    destroy(db.prepare("SELECT id FROM kluis_items WHERE user_id = ?").pluck().all(me) as string[]);
    db.prepare("DELETE FROM kluizen WHERE user_id = ?").run(me); bewaarPlekken(me, { mappen: [], blijft: [], laatst: {} });
    return { ok: true };
  });

  bronRoutes(app); uitRoutes(app); plekRoutes(app); toolsBackupRoutes(app);

  // ───────── Wat erin zit ─────────

  /** Alle koppen, in stukken: `na` = het laatste nummer dat je al hebt. Zoeken en sorteren doet het apparaat zelf. */
  app.get<{ Querystring: { na?: string } }>("/api/kluis/items", { schema: { querystring: object({ na: uuid }) } }, async (req) => {
    const items: object[] = []; let bytes = 0, last: string | null = null, more = false;
    for (const i of db.prepare("SELECT * FROM kluis_items WHERE user_id = ? AND klaar = 1 AND id > ? ORDER BY id").iterate(uid(req), req.query.na ?? "") as Iterable<ItemRow>) {
      if (bytes > PAGE_BYTES) { more = true; break; }
      items.push({ ...stamp(i), kop: i.kop, delen: i.delen }); bytes += i.kop.length + 100; last = i.id;
    }
    return { items, verder: more ? last : null, bewaarDagen: bewaarDagen(uid(req)) };
  });

  /**
   * Een item maken (versie 1) of de kop vervangen (de versie die je had + 1). Is hij intussen elders gewijzigd, dan 409 en
   * blijft alles zoals het is. Hetzelfde verzoek nog een keer sturen mag altijd.
   */
  const zet = (me: number, id: string, { kop, versie, delen }: Kop) => {
    const now = Date.now(), old = find(id);
    if (old && old.user_id !== me) throw fail(409, "Dit nummer is al in gebruik");
    if (old && old.versie === versie && old.kop === kop && old.delen === delen) return stamp(old);
    if (!old && versie !== 1) throw fail(404, "Dit staat niet meer in je kluis");
    if (old && (old.versie !== versie - 1 || old.delen !== delen || old.deleted_at)) throw fail(409, "Dit is intussen ergens anders gewijzigd");
    if (old) db.prepare("UPDATE kluis_items SET kop = ?, versie = ?, updated = ? WHERE id = ?").run(kop, versie, now, old.id);
    else {
      if ((db.prepare("SELECT COUNT(*) FROM kluis_items WHERE user_id = ?").pluck().get(me) as number) >= MAX_ITEMS) throw fail(400, "Je kluis is vol. Verwijder eerst iets.");
      db.prepare("INSERT INTO kluis_items (id, user_id, kop, versie, delen, klaar, created, updated) VALUES (?,?,?,1,?,?,?,?)").run(id, me, kop, delen, delen ? 0 : 1, now, now);
    }
    return stamp(find(id)!);
  };
  app.put<{ Params: { id: string }; Body: Kop }>("/api/kluis/items/:id", {
    schema: { params, body: object({ kop: b64(MAX_HEAD, 40), versie: integer(1), delen: integer(0, MAX_PARTS) }, ["kop", "versie", "delen"]) },
  }, async (req) => {
    vault(req); const release = reserveSpace(uid(req), req.body.kop.length);
    try { return zet(uid(req), req.params.id, req.body); } finally { release(); }
  });
  /**
   * Veel koppen tegelijk, zoals bij het binnenhalen van honderden wachtwoorden: één voor één zou minuten duren. Elk item telt apart: wat niet kan
   * (elders gewijzigd) komt terug met `fout`, de rest staat er dan gewoon.
   */
  app.put<{ Body: { items: (Kop & { id: string })[] } }>("/api/kluis/items", {
    bodyLimit: MAX_VEEL, schema: { body: object({ items: { type: "array", minItems: 1, maxItems: 200, items: object({ id: uuid, kop: b64(MAX_HEAD, 40), versie: integer(1), delen: integer(0, MAX_PARTS) }, ["id", "kop", "versie", "delen"]) } }, ["items"]) },
  }, async (req) => {
    vault(req); const release = reserveSpace(uid(req), req.body.items.reduce((n, i) => n + i.kop.length, 0));
    try {
      return { items: db.transaction(() => req.body.items.map((i) => {
        try { return zet(uid(req), i.id, i); } catch (err) { const { statusCode, message } = err as Error & { statusCode?: number }; if (![404, 409].includes(statusCode ?? 0)) throw err; return { id: i.id, fout: statusCode, error: message }; }
      }))() };
    } finally { release(); }
  });
  /** Veel items in één keer naar de prullenbak. */
  app.post<{ Body: { ids: string[] } }>("/api/kluis/items/weg", { schema: { body: object({ ids: { type: "array", minItems: 1, maxItems: 5000, items: uuid } }, ["ids"]) } }, async (req) => {
    const doe = db.prepare("UPDATE kluis_items SET deleted_at = ? WHERE id = ? AND user_id = ? AND klaar = 1 AND deleted_at IS NULL"), nu = Date.now();
    db.transaction(() => { for (const id of req.body.ids) doe.run(nu, id, uid(req)); })();
    return { ok: true };
  });

  /** Eén versleuteld deel. Met het laatste deel erbij is het bestand klaar; daarna verandert de inhoud nooit meer. */
  app.put<{ Params: { id: string; n: number }; Body: Buffer }>("/api/kluis/items/:id/delen/:n", { bodyLimit: MAX_PART, schema: { params: partParams } }, async (req) => {
    const i = own(req, req.params.id), n = req.params.n, data = req.body;
    if (!Buffer.isBuffer(data) || data.length < 16) throw fail(400, "Dit deel is leeg of beschadigd");
    if (n >= i.delen) throw fail(400, "Dit deel hoort niet bij het bestand");
    const sha256 = sha(data), there = db.prepare("SELECT sha256, path FROM kluis_delen WHERE item_id = ? AND n = ?").get(i.id, n) as { sha256: string; path: string } | undefined;
    if (there?.sha256 === sha256) return stamp(i);
    if (i.klaar) throw fail(409, "Dit bestand is al klaar");
    const dest = path.join(paths.files, sha256.slice(0, 2), sha256), rel = relData(dest), release = reserveSpace(i.user_id, data.length);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // Deze naam wordt na een stroomstoring vanzelf opgeruimd (cleanUploads van Bestanden).
      const tmp = path.join(config.dataDir, "tmp", `bestand-kluis-${crypto.randomBytes(8).toString("hex")}`);
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fs.writeFileSync(tmp, data); fs.renameSync(tmp, dest); fsyncFile(dest);
      if (getUser(i.user_id)?.status !== "active") throw fail(401, "Dit account is niet meer actief");
      db.transaction(() => {
        blobWritten(rel);
        db.prepare("INSERT INTO kluis_delen (item_id, n, user_id, path, size, sha256) VALUES (?,?,?,?,?,?) ON CONFLICT(item_id, n) DO UPDATE SET path = excluded.path, size = excluded.size, sha256 = excluded.sha256")
          .run(i.id, n, i.user_id, rel, data.length, sha256);
        const got = db.prepare("SELECT COUNT(*) FROM kluis_delen WHERE item_id = ?").pluck().get(i.id) as number;
        db.prepare("UPDATE kluis_items SET klaar = ?, updated = ? WHERE id = ?").run(got === i.delen ? 1 : 0, Date.now(), i.id);
      })();
    } finally { release(); }
    if (there) removeUnreferencedFiles([there.path]);
    return stamp(find(i.id)!);
  });
  app.get<{ Params: { id: string; n: number } }>("/api/kluis/items/:id/delen/:n", { schema: { params: partParams } }, async (req, reply) => {
    const i = own(req, req.params.id), part = db.prepare("SELECT path FROM kluis_delen WHERE item_id = ? AND n = ?").get(i.id, req.params.n) as { path: string } | undefined;
    const local = part ? await ensureLocal(part.path) : null;
    if (!local) throw fail(404, "De inhoud van dit bestand is nu niet beschikbaar");
    return reply.type("application/octet-stream").send(await fs.promises.readFile(local));
  });

  /** Naar de prullenbak; wat daar al ligt gaat definitief weg. */
  app.delete<{ Params: { id: string } }>("/api/kluis/items/:id", { schema: { params } }, async (req) => {
    const i = own(req, req.params.id);
    if (i.deleted_at || !i.klaar) destroy([i.id]);
    else db.prepare("UPDATE kluis_items SET deleted_at = ? WHERE id = ?").run(Date.now(), i.id);
    return { ok: true, prullenbak: !i.deleted_at };
  });
  app.post<{ Params: { id: string } }>("/api/kluis/items/:id/terugzetten", { schema: { params } }, async (req) => {
    const i = own(req, req.params.id);
    db.prepare("UPDATE kluis_items SET deleted_at = NULL WHERE id = ?").run(i.id);
    return stamp(find(i.id)!);
  });
}
