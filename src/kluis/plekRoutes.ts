/**
 * Bestanden en Kluis naast elkaar: welke mappen en soorten in de Kluis horen (plek.ts), wat er nog op slot moet, en een kijkje in Bestanden vanuit de
 * Kluis. Alle adressen beginnen met /api/kluis, want alleen daar mag de kluis in de app bij.
 */
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { blocked, fail, getFile, type FileRow } from "../bestanden/basis.js";
import { magWeg } from "../bestanden/bewaard.js";
import { isShared, kijktMee } from "../bestanden/delen.js";
import { change, createFolder, destroy, freeName, liveFolder, pathOf, trash, treeIds } from "../bestanden/store.js";
import { db } from "../db.js";
import { netteNaam } from "../import/bestanden.js";
import { plat } from "../plat.js";
import { kluisgedrag } from "./gedrag.js";
import { SOORTEN } from "./soorten.js";
import { bewaarPlekken, eigenLijst, heeftKluis, hoortInKluis, isKluismap, kluismappen, kluismapVan, laatStaan, plekken, wachtrij, type Waar } from "./plek.js";

const DEEL = 2 * 1024 ** 2, MAX_RIJEN = 1000, MAX_WACHT = 2000;
const nummer = object({ id: integer(0) }, ["id"]), nummers = (max: number) => ({ type: "array", maxItems: max, items: integer(1) });
/** Van boven naar beneden, het item zelf niet meegeteld. */
const mappenVan = (f: FileRow) => pathOf(db, f.parent_id);
const kijken = (id: number) => pathOf(db, id).some((m) => kijktMee(m.id));

export function plekRoutes(app: FastifyInstance) {
  const open = () => { const why = blocked(); if (why) throw fail(503, why); };
  const mijn = (user: number, id: number) => { const f = getFile(id); if (!f || f.user_id !== user || f.deleted_at) throw fail(404, "Dit staat niet meer in Bestanden"); return f; };

  // ───────── Wat je kiest ─────────

  app.get("/api/kluis/plek", async (req) => {
    const me = uid(req), p = plekken(me);
    return { bestaat: heeftKluis(me), herken: SOORTEN, gedrag: kluisgedrag.van(me), woorden: p.woorden, laatst: p.laatst, blijft: p.blijft.length, mappen: kluismappen(me).map((f) => ({ id: f.id, naam: f.name, in: mappenVan(f).map((m) => m.name).join(" / ") })) };
  });
  /** Van een map een Kluismap maken, of juist weer een gewone map. Aan wat erin staat verandert hier nog niets. */
  app.put<{ Params: { id: number }; Body: { kluis: boolean; naam?: string } }>("/api/kluis/plek/map/:id", {
    schema: { params: nummer, body: object({ kluis: { type: "boolean" }, naam: string(1000) }, ["kluis"]) },
  }, async (req) => {
    open(); const me = uid(req), map = liveFolder(me, req.params.id)!, { mappen } = plekken(me);
    if (req.body.kluis && !mappen.includes(map.id)) {
      if (!heeftKluis(me)) throw fail(409, "Maak eerst je Kluis");
      if (kijken(map.id) || treeIds(map.id).some((id) => kijktMee(id))) throw fail(409, "Deze map wordt gedeeld. Stop eerst met delen, dan kan hij in je Kluis.");
      magWeg(map);
    }
    const rest = mappen.filter((id) => id !== map.id && getFile(id)); bewaarPlekken(me, { mappen: req.body.kluis ? [...rest, map.id] : rest });
    db.prepare("UPDATE files SET updated = updated WHERE id = ?").run(map.id); // zo ververst Bestanden, waar het slotje nu komt of gaat
    const naam = req.body.naam && netteNaam(req.body.naam), nu = naam && naam !== map.name ? change(map, { name: freeName(me, map.parent_id, naam, true, map.id) }) : map;
    return { id: nu.id, naam: nu.name, kluis: req.body.kluis };
  });
  /** Een map uit de Kluis ook in Bestanden tonen: een lege Kluismap met die naam. */
  app.post<{ Body: { naam: string } }>("/api/kluis/plek/map", { schema: { body: object({ naam: string(1000) }, ["naam"]) } }, async (req) => {
    open(); const me = uid(req); if (!heeftKluis(me)) throw fail(409, "Maak eerst je Kluis");
    const naam = netteNaam(req.body.naam), leeg = kluismappen(me).find((m) => m.name === naam && !m.parent_id && m.created > Date.now() - 6e5 && treeIds(m.id).length === 1);
    const map = leeg ?? createFolder(me, null, freeName(me, null, naam, true)); // net gemaakt: hetzelfde verzoek nog een keer
    if (!leeg) bewaarPlekken(me, { mappen: [...plekken(me).mappen, map.id] });
    return { id: map.id, naam: map.name };
  });
  app.put<{ Body: { ids: number[]; blijft: boolean } }>("/api/kluis/plek/blijft", { schema: { body: object({ ids: nummers(MAX_WACHT), blijft: { type: "boolean" } }, ["ids", "blijft"]) } }, async (req) => {
    const me = uid(req); laatStaan(me, req.body.ids.filter((id) => getFile(id)?.user_id === me), req.body.blijft); return { ok: true };
  });
  /** Alles wat ooit "blijft in Bestanden" kreeg mag weer worden voorgesteld. */
  app.delete("/api/kluis/plek/blijft", async (req) => { bewaarPlekken(uid(req), { blijft: [] }); return { ok: true }; });
  app.put<{ Body: { woorden: string } }>("/api/kluis/plek/woorden", { schema: { body: object({ woorden: { type: "string", maxLength: 1000 } }, ["woorden"]) } }, async (req) => {
    const woorden = eigenLijst(req.body.woorden); bewaarPlekken(uid(req), { woorden }); return { ok: true, woorden };
  });
  /** Waar je iets uit de Kluis het laatst bewaarde: dat staat de volgende keer klaar. */
  app.put<{ Body: { soort: string; waar: Waar; map?: number } }>("/api/kluis/plek/laatst", {
    schema: { body: object({ soort: { enum: ["formulier", "idkopie"] }, waar: { enum: ["bestanden", "kluis", "apparaat"] }, map: integer(0) }, ["soort", "waar"]) },
  }, async (req) => {
    const me = uid(req), { soort, waar, map = 0 } = req.body; bewaarPlekken(me, { laatst: { ...plekken(me).laatst, [soort]: { waar, map } } }); return { ok: true };
  });

  // ───────── Wat nog op slot moet ─────────

  app.get("/api/kluis/wacht", async (req) => {
    const me = uid(req), { hoe, origineel } = kluisgedrag.van(me), r = wachtrij(me, kijktMee);
    return {
      hoe, origineel, kanNiet: r.kanNiet.slice(0, 20), mappen: kluismappen(me).map((m) => ({ id: m.id, naam: m.name })), totaal: r.items.length,
      items: r.items.slice(0, MAX_WACHT).map(({ f, map, soort }) => {
        const pad = mappenVan(f);
        return { id: f.id, sha: f.sha256, naam: f.name, grootte: f.size, gewijzigd: f.updated, soort, in: pad.map((m) => m.name).join(" / "), mappen: map ? pad.slice(pad.findIndex((m) => m.id === map)).map((m) => ({ id: m.id, naam: m.name })) : [] };
      }),
    };
  });
  /** Deze bestanden staan nu in de Kluis: het leesbare origineel weg. Per bestand, want de rest kan gewoon doorgaan. */
  app.post<{ Body: { bestanden: { id: number; sha: string; item: string }[]; definitief: boolean } }>("/api/kluis/bron/weg", {
    bodyLimit: 2_000_000,
    schema: { body: object({ definitief: { type: "boolean" }, bestanden: { type: "array", maxItems: MAX_WACHT, items: object({ id: integer(1), sha: string(64), item: string(36) }, ["id", "sha", "item"]) } }, ["bestanden", "definitief"]) },
  }, async (req) => {
    open(); const me = uid(req), weg: number[] = [], bleef: number[] = [], gebruikt = new Set<string>();
    const item = db.prepare("SELECT delen FROM kluis_items WHERE id = ? AND user_id = ? AND klaar = 1 AND deleted_at IS NULL").pluck();
    for (const b of req.body.bestanden) {
      const f = getFile(b.id);
      if (!f || (f.user_id === me && f.deleted_at)) { weg.push(b.id); continue; } // al gedaan: hetzelfde verzoek mag nog een keer komen
      const klopt = f.user_id === me && !f.is_folder && f.sha256 === b.sha && !gebruikt.has(b.item) && item.get(b.item, me) === Math.max(1, Math.ceil(f.size / DEEL));
      gebruikt.add(b.item); if (!klopt) { bleef.push(b.id); continue; }
      trash(f); if (req.body.definitief) destroy([f.id]); weg.push(b.id);
    }
    return { weg, bleef };
  });

  // ───────── Een kijkje in Bestanden ─────────

  const rij = (me: number, hoort: ReturnType<typeof hoortInKluis>) => (f: FileRow) => ({
    id: f.id, naam: f.name, isMap: !!f.is_folder, grootte: f.size, sha: f.sha256, gewijzigd: f.updated, gedeeld: isShared(f.id), ...(f.is_folder ? { kluis: isKluismap(me, f.id) } : { soort: hoort({ id: f.id, naam: f.name }) }),
  });
  app.get<{ Params: { id: number } }>("/api/kluis/naast/:id", { schema: { params: nummer } }, async (req) => {
    const me = uid(req), map = liveFolder(me, req.params.id || null);
    const rijen = db.prepare("SELECT * FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND deleted_at IS NULL ORDER BY is_folder DESC, name COLLATE NOCASE, id LIMIT ?").all(me, map?.id ?? 0, MAX_RIJEN) as FileRow[];
    return { id: map?.id ?? 0, naam: map?.name ?? "", boven: map?.parent_id ?? 0, kluismap: kluismapVan(me, map?.id ?? null), items: rijen.map(rij(me, hoortInKluis(me))) };
  });
  app.get<{ Params: { id: number } }>("/api/kluis/naast/bestand/:id", { schema: { params: nummer } }, async (req) => {
    const me = uid(req), f = mijn(me, req.params.id); if (f.is_folder) throw fail(400, "Dit is een map");
    let weigering = ""; try { magWeg(f); } catch (err) { weigering = (err as Error).message; }
    const soort = hoortInKluis(me, true)({ id: f.id, naam: f.name });
    return { ...rij(me, hoortInKluis(me))(f), soort, gedeeld: kijken(f.id), weigering, map: f.parent_id ?? 0 };
  });
  /** De zoekterm staat in het verzoek zelf en niet in het adres: zo komt hij in geen enkel logboek. */
  app.post<{ Body: { q: string } }>("/api/kluis/naast/zoek", { schema: { body: object({ q: string(200) }, ["q"]) } }, async (req) => {
    const me = uid(req), rijen = db.prepare("SELECT * FROM files WHERE user_id = ? AND deleted_at IS NULL AND instr(plat(name), ?) ORDER BY is_folder DESC, updated DESC, id DESC LIMIT 200").all(me, plat(req.body.q).trim()) as FileRow[];
    const maak = rij(me, hoortInKluis(me)); return { items: rijen.map((f) => ({ ...maak(f), in: mappenVan(f).map((m) => m.name).join(" / ") })) };
  });
}
