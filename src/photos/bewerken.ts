/** Een foto bekijken op schermformaat, bewerken en downloaden. Het rekenwerk staat in beeld.ts. */
import type { FastifyInstance } from "fastify";
import path from "node:path";
import { db } from "../db.js";
import { uid } from "../auth.js";
import { list, object } from "../apiContract.js";
import { absData, ensureLocal } from "../blobs.js";
import { staatHier } from "../ingepakt.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { beeld, fotoRij, herstelMinis, netRecept, receptVan, type Recept } from "./beeld.js";
import { zwaarRonde } from "../druk.js";
import { sendFileRange } from "../bereik.js";
import { addPhotoFromFile } from "./store.js";
import { plekVan, zetPlek } from "../omgevingen/index.js";
import { accessiblePhoto } from "../delen/toegang.js";

export const FOTO_FEATURE = "fotos-bewerken-v1";
export const fotoBlocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FOTO_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
/** Rechttrekken en zwart maken. Een server die dat nog niet kent zou de foto zonder zwarte vlakken laten zien. */
export const VLAK_FEATURE = "fotos-zwart-v1";
FEATURES.push(VLAK_FEATURE);
const vierhoek = { type: "array", minItems: 8, maxItems: 8, items: { type: "number", minimum: 0, maximum: 1 } } as const;
const schuif = { type: "integer", minimum: -100, maximum: 100 } as const;

/** Wat er aan een foto mag gebeuren; ook voor een plaatje in Bestanden (bestanden/plaatjes.ts). */
export const RECEPT = { zwart: { type: "array", maxItems: 40, items: vierhoek }, recht: vierhoek, snij: { type: "array", minItems: 4, maxItems: 4, items: { type: "number", minimum: 0, maximum: 1 } }, spiegel: { type: "boolean" }, draai: { enum: [0, 90, 180, 270] }, licht: schuif, contrast: schuif, kleur: schuif } as const;

export function bewerkRoutes(app: FastifyInstance) {
  type Id = { Params: { id: string }; Querystring: { origineel?: string } };
  const zie = (id: string, wie: number) => (accessiblePhoto(id, wie) ? fotoRij(id) : undefined);

  /** Heeft de eigenaar iets zwart gemaakt, dan krijgt een ander met wie de foto gedeeld is het origineel niet. */
  const heel = (id: number, wie: number, vraag?: string) => !!vraag && (mag(String(id), wie) || !receptVan(id)?.zwart);

  /** Op schermformaat, met de bewerking erin. Met ?origineel=1 zonder: dat gebruikt het bewerkscherm. */
  app.get<Id>("/api/photos/:id/beeld", async (req, reply) => {
    const p = zie(req.params.id, uid(req)), b = p && (await beeld(p, "groot", { zonderBewerking: heel(p.id, uid(req), req.query.origineel) }));
    return b ? sendFileRange(req, reply, b.file, b.mime) : reply.code(404).send();
  });

  /** Wat je krijgt bij Downloaden: de bewerkte foto op volle grootte, of anders het origineel. */
  app.get<Id>("/api/photos/:id/download", async (req, reply) => {
    const p = zie(req.params.id, uid(req)); if (!p) return reply.code(404).send();
    const b = !heel(p.id, uid(req), req.query.origineel) && receptVan(p.id) ? await beeld(p, "vol") : null, file = b?.file ?? (await ensureLocal(p.path));
    if (!file) return reply.code(404).send();
    reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(b ? `${path.parse(p.filename).name}-bewerkt.jpg` : p.filename)}`);
    return sendFileRange(req, reply, file, b?.mime ?? p.mime);
  });

  const mag = (id: string, wie: number) => !!db.prepare("SELECT 1 FROM photos WHERE id=? AND user_id=? AND is_video=0 AND deleted_at IS NULL").get(id, wie);
  app.put<{ Params: { id: string }; Body: Recept }>("/api/photos/:id/bewerking", {
    schema: { body: object(RECEPT) },
  }, async (req, reply) => {
    const why = fotoBlocked(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    if (!mag(req.params.id, uid(req))) return reply.code(404).send({ error: "Alleen je eigen foto's kun je bewerken" });
    const recept = netRecept(req.body), nu = Date.now();
    if ((recept?.zwart || recept?.recht) && runtime.featureMissing(VLAK_FEATURE)) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." });
    if (recept) db.prepare("INSERT INTO foto_bewerkingen (photo_id, recept, gewijzigd) VALUES (?,?,?) ON CONFLICT(photo_id) DO UPDATE SET recept=excluded.recept, gewijzigd=excluded.gewijzigd").run(req.params.id, JSON.stringify(recept), nu);
    else db.prepare("DELETE FROM foto_bewerkingen WHERE photo_id=?").run(req.params.id);
    return { ok: true, bewerkt: recept ? nu : null };
  });

  /** Bewerkt bewaren als een nieuwe foto, op dezelfde dag en plek. De foto zelf blijft zoals hij was. */
  app.post<{ Params: { id: string }; Body: Recept }>("/api/photos/:id/kopie", { schema: { body: object(RECEPT) } }, async (req, reply) => {
    const why = fotoBlocked(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    if (!mag(req.params.id, uid(req))) return reply.code(404).send({ error: "Alleen je eigen foto's kun je bewerken" });
    const recept = netRecept(req.body), p = fotoRij(req.params.id)!; if (!recept) return reply.code(400).send({ error: "Er is nog niets veranderd aan deze foto" });
    const klaar = await beeld(p, "vol", { recept }), oud = db.prepare("SELECT taken_at, lat, lon, camera, description FROM photos WHERE id=?").get(p.id) as { taken_at: number; lat: number | null; lon: number | null; camera: string | null; description: string | null };
    if (!klaar) return reply.code(404).send({ error: "De inhoud van deze foto is nu niet beschikbaar" });
    const { id, duplicate } = await addPhotoFromFile(klaar.file, { filename: `${path.parse(p.filename).name}-bewerkt.jpg`, takenAt: oud.taken_at }, { userId: uid(req) });
    if (duplicate) db.prepare("UPDATE photos SET deleted_at=NULL WHERE id=? AND user_id=?").run(id, uid(req)); // dezelfde bewerking lag nog in de prullenbak
    else db.prepare("UPDATE photos SET lat=?, lon=?, camera=?, description=? WHERE id=?").run(oud.lat, oud.lon, oud.camera, oud.description, id);
    const plek = duplicate ? undefined : plekVan(uid(req), "foto", p.id); if (plek && !plek.vast) zetPlek(uid(req), "foto", id, plek.id);
    return { id };
  });

  /**
   * Welke van deze bestanden (SHA-256) staan veilig in je cloud? Voor "Ruimte vrijmaken" in de app: wat hier terugkomt, mag van de
   * telefoon af. Dus niet wat in de prullenbak ligt, en ook niet wat nog wacht op zijn tweede kopie.
   */
  app.post<{ Body: { sha256: string[] } }>("/api/photos/aanwezig", { schema: { body: object({ sha256: list({ type: "string", pattern: "^[0-9a-f]{64}$" }, 500) }, ["sha256"]) } }, async (req) => {
    const wacht = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get() ? " AND NOT EXISTS (SELECT 1 FROM blob_queue q WHERE q.rel = photos.path)" : "";
    const zoek = db.prepare(`SELECT path FROM photos WHERE sha256=? AND user_id=? AND deleted_at IS NULL${wacht}`).pluck();
    // Met een cluster staat elk bestand in de opslag; zonder cluster moet het hier echt op de schijf staan.
    return { veilig: req.body.sha256.filter((s) => { const p = zoek.get(s, uid(req)) as string | undefined; return !!p && (runtime.enabled || staatHier(absData(p))); }) };
  });

  const timer = setInterval(() => void zwaarRonde("kleinefotos", () => herstelMinis()).catch((e) => console.error("kleine foto's:", (e as Error).message)), 20_000);
  timer.unref(); app.addHook("onClose", async () => { clearInterval(timer); });
}
