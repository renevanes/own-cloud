/** Waar een bestand of map bewaard wordt, waarom, en zelf kiezen dat het altijd snel blijft of juist goedkoop mag. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { pathOf } from "../bestanden/store.js";
import { clusterService } from "../cluster/routes.js";
import { runtime } from "../cluster/runtime.js";
import { SERVER_MIN, laagVan, wachtdagen, type Gebruik } from "../cluster/lagen.js";
import { noteerKeuze } from "../cluster/soortenroutes.js";
import { tempoNu, vergeetVaste } from "../cluster/verdelen.js";
import { db, getSetting } from "../db.js";
import { staatHier } from "../ingepakt.js";
import { absData } from "../blobs.js";
import { OWNER_ID } from "../users.js";
import { bewaarGebruik } from "./gebruik.js";
import { FUNCTIE, opties } from "./opties.js";
import { blocked, fail, getFile, type FileRow } from "../bestanden/basis.js";

const keuzeVan = (id: number) => db.prepare("SELECT wijze FROM opslag_vast WHERE file_id = ?").pluck().get(id) as string | undefined;

export function plekRoutes(app: FastifyInstance) {
  const mijn = (req: FastifyRequest, id: string): FileRow => {
    const f = getFile(Number(id));
    if (!f || f.user_id !== uid(req) || f.deleted_at) throw fail(404, "Dit bestand is er niet meer");
    return f;
  };
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/opslag", async (req) => {
    const f = mijn(req, req.params.id), svc = clusterService(), boven = f.parent_id === null ? [] : pathOf(db, f.parent_id).reverse();
    const van = boven.find((m) => keuzeVan(m.id)), uit = { keuze: keuzeVan(f.id) ?? "vanzelf", van: van ? { naam: van.name, keuze: keuzeVan(van.id) } : null, buiten: !!svc?.cfg.stores.length };
    if (f.is_folder || !f.path || !svc?.db || !uit.buiten) return uit;
    bewaarGebruik();
    const g = db.prepare("SELECT laatst, dagen FROM bestand_gebruik WHERE rel = ?").get(f.path) as Gebruik | undefined, t = tempoNu(svc, f.path);
    const opslagen = await Promise.all(svc.stores.map(async (s) => {
      const o = await s.list(`blobs/${f.path}`).then((l) => l.find((x) => x.key === `blobs/${f.path}`), () => null);
      return { naam: s.name, laag: o ? laagVan(o.klasse) : null, bereikbaar: o !== null };
    }));
    return { ...uit, server: staatHier(absData(f.path)), opslagen, gebruik: g ?? null, klein: f.size < SERVER_MIN, dagen: t ? wachtdagen(t.dagen, f.size, g, opties(getSetting).slim) : null };
  });
  app.put<{ Params: { id: string }; Body: { keuze: string } }>("/api/bestanden/:id/opslag", { schema: { body: object({ keuze: { type: "string", enum: ["vanzelf", "snel", "goedkoop"] } }, ["keuze"]) } }, async (req) => {
    const f = mijn(req, req.params.id), dicht = blocked() ?? (runtime.featureMissing(FUNCTIE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null), { keuze } = req.body;
    if (dicht) throw fail(503, dicht);
    if (keuze === "vanzelf") db.prepare("DELETE FROM opslag_vast WHERE file_id = ?").run(f.id);
    else db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?,?,?) ON CONFLICT(file_id) DO UPDATE SET wijze = excluded.wijze").run(f.id, f.user_id, keuze);
    if (f.user_id === OWNER_ID) noteerKeuze(f.user_id, [{ wat: "vast", naar: keuze, naam: f.name }]); // de naam van een bestand van een ander hoort de eigenaar niet te zien
    const svc = clusterService(); if (svc) { vergeetVaste(svc); svc.verdeelNu(); }
    return { ok: true };
  });
}
