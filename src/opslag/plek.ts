/** Waar een bestand of map bewaard wordt, wat dat kost, hoe snel het opent, en zelf kiezen dat het altijd snel blijft, goedkoop mag of naar het archief gaat. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { pathOf } from "../bestanden/store.js";
import { clusterService } from "../cluster/routes.js";
import { runtime } from "../cluster/runtime.js";
import { SERVER_MIN, laagVan, wachtdagen, type Gebruik } from "../cluster/lagen.js";
import { tempoNu } from "../cluster/verdelen.js";
import { db, getSetting } from "../db.js";
import { staatHier } from "../ingepakt.js";
import { absData } from "../blobs.js";
import { access } from "../bestanden/delen.js";
import { bewaarGebruik, telOpnieuw } from "./gebruik.js";
import { FUNCTIE, opties } from "./opties.js";
import { eisArchief, naKeuze, zetKeuze } from "./archief/index.js";
import { kanArchief, prijsVan, terugKost } from "./archief/kan.js";
import { VAST, gearchiveerd, gekozenVoor, keuzeVoor, type Vast } from "./vast.js";
import { blocked, fail, getFile, type FileRow } from "../bestanden/basis.js";

const keuzeVan = (id: number) => db.prepare("SELECT wijze FROM opslag_vast WHERE file_id = ?").pluck().get(id) as string | undefined;

export function plekRoutes(app: FastifyInstance) {
  const mijn = (req: FastifyRequest, id: string): FileRow => {
    const f = getFile(Number(id));
    if (!f || f.user_id !== uid(req) || f.deleted_at) throw fail(404, "Dit bestand is er niet meer");
    return f;
  };
  /** Ook voor wie het alleen mag bekijken: die moet weten waarom iets niet meteen opent. Waar het in zit ziet alleen de eigenaar. */
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/opslag", async (req) => {
    const a = access(req.params.id, uid(req)), f = a?.file; if (!f || f.deleted_at) throw fail(404, "Dit bestand is er niet meer");
    const svc = clusterService(), k = keuzeVoor(db)(f.id), van = a.owner && k && k.van !== f.id ? { naam: pathOf(db, k.van).at(-1)!.name, keuze: k.wijze } : null;
    const uit = { mijn: a.owner, keuze: (a.owner && keuzeVan(f.id)) || "vanzelf", van, archief: gearchiveerd(k?.wijze) ? k!.wijze : null, buiten: !!svc?.cfg.stores.length, kan: kanArchief(svc) };
    if (f.is_folder || !f.path || !svc?.db || !uit.buiten) return uit;
    bewaarGebruik();
    const g = db.prepare("SELECT laatst, dagen FROM bestand_gebruik WHERE rel = ?").get(f.path) as Gebruik | undefined, t = tempoNu(svc, f.path), server = staatHier(absData(f.path));
    const opslagen = await Promise.all(svc.stores.map(async (s) => {
      const o = await s.list(`blobs/${f.path}`).then((l) => l.find((x) => x.key === `blobs/${f.path}`), () => null), laag = o ? laagVan(o.klasse) : null, prijs = laag && prijsVan(svc, s.config, laag);
      return { naam: s.name, laag, bereikbaar: o !== null, kosten: o && prijs !== null ? (o.size / 1e9) * prijs! : null };
    }));
    // Een opslag die geen antwoord geeft heeft het misschien ook: dan proberen we het gewoon.
    const opent = server ? "meteen" : opslagen.some((o) => (o.laag && o.laag !== "archief") || !o.bereikbaar) || !opslagen.some((o) => o.laag) ? "ophalen" : "wachten", terug = opent === "wachten" ? terugKost(svc) : null;
    const komt = db.prepare("SELECT gevraagd FROM opslag_terug WHERE file_id = ? AND user_id = ? AND klaar IS NULL").pluck().get(f.id, uid(req)) as number | undefined;
    return { ...uit, server, opslagen, opent, grootte: f.size, terugKost: terug === null ? null : (terug * f.size) / 1e9, komt: komt ?? null, /** Dezelfde inhoud staat ook ergens waar die niet gearchiveerd is. */ ook: k?.wijze === "diep" && gekozenVoor(db, f.path)?.wijze !== "diep",
      gebruik: g ?? null, klein: f.size < SERVER_MIN, dagen: t ? wachtdagen(t.dagen, f.size, g, opties(getSetting).slim) : null };
  });
  app.put<{ Params: { id: string }; Body: { keuze: "vanzelf" | Vast } }>("/api/bestanden/:id/opslag", { schema: { body: object({ keuze: { type: "string", enum: ["vanzelf", ...VAST] } }, ["keuze"]) } }, async (req) => {
    const f = mijn(req, req.params.id), dicht = blocked() ?? (runtime.featureMissing(FUNCTIE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null), { keuze } = req.body;
    if (dicht) throw fail(503, dicht);
    if (gearchiveerd(keuze) || keuze === "gewoon") { eisArchief(keuze); telOpnieuw(); }
    db.transaction(() => zetKeuze(f, keuze === "vanzelf" ? null : keuze))();
    naKeuze(f.user_id, [{ naar: keuze, naam: f.name }]);
    return { ok: true };
  });
}
