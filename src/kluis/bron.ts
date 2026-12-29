/**
 * Een map uit Bestanden op slot zetten. De kluispagina op het toestel leest de map hier in stukken, versleutelt alles met de sleutel
 * van de gebruiker en zet het als gewone kluis-items terug (routes.ts). Pas als alles er versleuteld en compleet staat, en er in de map
 * intussen niets is veranderd, gaat het leesbare origineel weg: in één keer, of helemaal niet.
 *
 * Alle adressen beginnen met /api/kluis, want alleen daar mag de kluis in de app bij.
 */
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { magWeg } from "../bestanden/bewaard.js";
import { isShared } from "../bestanden/delen.js";
import { destroy, liveFolder, trash, treeIds } from "../bestanden/store.js";
import { blobSlot, ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { blocked, fail, getFile, type FileRow } from "../bestanden/basis.js";

/** Zelfde maat als web/kluis/geheim.js (DEEL). */
const DEEL = 2 * 1024 ** 2;
const delenVan = (grootte: number) => Math.max(1, Math.ceil(grootte / DEEL));
const nummer = object({ id: integer(1) }, ["id"]);

const levend = (map: number) => treeIds(map).map((id) => getFile(id)!).filter((f) => f && !f.deleted_at && f.id !== map);
const mappenIn = (user: number, map: number | null) =>
  db.prepare("SELECT id, name AS naam FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND is_folder = 1 AND deleted_at IS NULL ORDER BY name COLLATE NOCASE, id").all(user, map ?? 0);

export function bronRoutes(app: FastifyInstance) {
  app.get("/api/kluis/bron", async (req) => ({ mappen: mappenIn(uid(req), null) }));

  app.get<{ Params: { id: number } }>("/api/kluis/bron/:id", { schema: { params: nummer } }, async (req) => {
    const map = liveFolder(uid(req), req.params.id)!, items = levend(map.id);
    let weigering = ""; try { magWeg(map); } catch (err) { weigering = (err as Error).message; }
    return {
      id: map.id, naam: map.name, boven: map.parent_id, mappen: mappenIn(uid(req), map.id), weigering, gedeeld: [map, ...items].some((f) => isShared(f.id)),
      items: items.map((f) => ({ id: f.id, ouder: f.parent_id, isMap: !!f.is_folder, naam: f.name, grootte: f.size, sha: f.sha256, gewijzigd: f.updated })),
    };
  });

  /** Eén stuk van een bestand, zolang de inhoud nog dezelfde is als in de lijst. */
  app.get<{ Params: { id: number; sha: string; n: number } }>("/api/kluis/bron/deel/:id/:sha/:n", {
    schema: { params: object({ id: integer(1), sha: string(64), n: integer(0) }, ["id", "sha", "n"]) },
  }, async (req, reply) => {
    const f = getFile(req.params.id), { sha, n } = req.params;
    if (!f || f.user_id !== uid(req) || f.is_folder || f.deleted_at) throw fail(404, "Dit bestand staat niet meer in Bestanden");
    if (f.sha256 !== sha) throw fail(409, "Dit bestand is intussen gewijzigd");
    const slot = f.path && blobSlot.waarom?.(f.path); if (slot) throw fail(423, slot);
    const local = f.path ? await ensureLocal(f.path, { stil: true }) : null;
    if (!local) throw fail(404, "De inhoud van dit bestand is nu niet beschikbaar");
    const stuk = Buffer.alloc(Math.max(0, Math.min(DEEL, f.size - n * DEEL))), h = await fs.promises.open(local);
    try { for (let at = 0; at < stuk.length;) { const { bytesRead } = await h.read(stuk, at, stuk.length - at, n * DEEL + at); if (!bytesRead) throw fail(500, "Dit bestand is niet compleet"); at += bytesRead; } }
    finally { await h.close(); }
    return reply.type("application/octet-stream").header("Cache-Control", "no-store").send(stuk);
  });

  /** Alles staat in de kluis: het origineel weg. `bestanden` = wat het toestel heeft gelezen, en welk item het werd. */
  app.post<{ Body: { map: number; bestanden: { id: number; sha: string; item: string }[]; definitief: boolean } }>("/api/kluis/bron/klaar", {
    bodyLimit: 2_000_000,
    schema: { body: object({ map: integer(1), definitief: { type: "boolean" }, bestanden: { type: "array", maxItems: 5000, items: object({ id: integer(1), sha: string(64), item: string(36) }, ["id", "sha", "item"]) } }, ["map", "bestanden", "definitief"]) },
  }, async (req) => {
    const why = blocked(); if (why) throw fail(503, why);
    const me = uid(req), { bestanden, definitief } = req.body, oud = getFile(req.body.map);
    if (!oud || (oud.user_id === me && oud.deleted_at)) return { ok: true }; // al gedaan: hetzelfde verzoek mag nog een keer komen
    const map = liveFolder(me, req.body.map)!, gelezen = new Map(bestanden.map((b) => [b.id, b])), gebruikt = new Set<string>();
    const item = db.prepare("SELECT delen FROM kluis_items WHERE id = ? AND user_id = ? AND klaar = 1 AND deleted_at IS NULL").pluck();
    db.transaction(() => {
      const nu = levend(map.id).filter((f: FileRow) => !f.is_folder);
      const klopt = nu.length === gelezen.size && nu.every((f) => {
        const b = gelezen.get(f.id); if (!b || b.sha !== f.sha256 || gebruikt.has(b.item)) return false;
        gebruikt.add(b.item); return item.get(b.item, me) === delenVan(f.size);
      });
      if (!klopt) throw fail(409, "Er is intussen iets in deze map veranderd. Er is niets weggegooid. Zet hem nog een keer op slot, dan gaat alleen het verschil mee.");
      trash(map);
    })();
    if (definitief) destroy([map.id]);
    return { ok: true };
  });
}
