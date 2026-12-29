/**
 * Een foto of plaatje in Bestanden bekijken op schermformaat en bewerken, met hetzelfde rekenwerk als Foto's (photos/beeld.ts).
 * Anders dan bij Foto's bewaren we hier geen recept maar het resultaat: een bestand is wat het is. De vorige inhoud blijft staan
 * bij Oude versies. Is er iets zwart gemaakt, dan komt er altijd een nieuw bestand: anders is het in de oude versie nog te lezen.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { bewaard, maakBeeld, netRecept, type Recept } from "../photos/beeld.js";
import { fotoBlocked, RECEPT } from "../photos/bewerken.js";
import { sendFileRange } from "../bereik.js";
import { boundedWork, reserveSpace } from "../work.js";
import { plekVan, zetPlek } from "../omgevingen/index.js";
import { access } from "./delen.js";
import { addFile, uploadDir } from "./store.js";
import { blocked, fail, type FileRow } from "./basis.js";
import { nietHier } from "../opslag/archief/merk.js";
import { MINI_MAX, PLAATJE as KAN, vastBeeld } from "../opslag/archief/beeld.js";
import { gezien } from "./gezien.js";

const vorm = (naam: string) => (/\.png$/i.test(naam) ? "png" : /\.webp$/i.test(naam) ? "webp" : "jpg") as "png" | "webp" | "jpg";
/** Deze soorten kunnen we in hetzelfde formaat terugschrijven; de rest wordt een nieuw bestand. */
const ZELFDE = /\.(jpe?g|png|webp)$/i;

export const isPlaatje = (f: { name: string }) => KAN.test(f.name);
/** Klein, voor in een lijst; null als dat niet kan. Een heel groot plaatje slaan we over: dat zou voor een klein voorbeeld van ver opgehaald moeten worden. */
export const miniVan = async (f: FileRow): Promise<string | null> => ((f.size ?? 0) > MINI_MAX ? null : await vastBeeld(f.sha256) ?? bewaard(`${f.sha256}-bestand-mini.webp`, async (doel) => {
  const bron = f.path ? await ensureLocal(f.path, { stil: true }) : null; if (!bron) throw new Error("geen inhoud");
  await maakBeeld(bron, null, "mini", doel, f.name);
}).catch(() => null));

/** Op schermformaat, ook van een soort die de browser zelf niet kent (HEIC, TIFF). */
export const grootVan = (f: FileRow, bron: string) => bewaard(`${f.sha256}-bestand.webp`, (doel) => maakBeeld(bron, null, "groot", doel, f.name));

export function plaatjesRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const pak = (req: FastifyRequest): { file: FileRow; write: boolean } => {
    const a = access((req.params as { id: string }).id, uid(req));
    if (!a || a.file.deleted_at || a.file.is_folder) throw fail(404, "Dit bestand bestaat niet meer");
    if (!KAN.test(a.file.name)) throw fail(400, "Dit is geen foto of plaatje");
    return a;
  };
  const lokaal = async (f: FileRow) => (f.path ? await ensureLocal(f.path) : null) ?? (() => { const mis = nietHier(f); throw fail(mis.code, mis.tekst); })();
  const mis = () => fail(415, "Dit plaatje kan je cloud niet lezen. Downloaden kan wel.");

  /** In de kop staat welke inhoud dit is. */
  app.get("/api/bestanden/:id/beeld", async (req, reply) => {
    const { file } = pak(req), bron = await lokaal(file);
    const f = await grootVan(file, bron).catch(() => { throw mis(); });
    gezien(file, { mens: uid(req) });
    return sendFileRange(req, reply.header("X-Versie", file.sha256!), f, "image/webp", "private, no-cache");
  });

  /** Klein, voor in de lijst. Het telt niet als openen, anders blijft alles wat je langsbladert in de snelle opslag (opslag/gebruik.ts). */
  app.get("/api/bestanden/:id/mini", async (req, reply) => {
    const f = await miniVan(pak(req).file);
    return f ? sendFileRange(req, reply, f, "image/webp", "private, max-age=604800") : reply.code(404).send();
  });

  /** Bewerken. `nieuw`: als nieuw bestand ernaast. `basis` is de inhoud die je zag, zodat je het werk van een ander niet overschrijft. */
  app.post<{ Params: { id: string }; Body: { recept: Recept; basis: string; nieuw?: boolean } }>("/api/bestanden/:id/foto", {
    schema: { body: object({ recept: object(RECEPT), basis: { type: "string", pattern: "^[0-9a-f]{64}$" }, nieuw: { type: "boolean" } }, ["recept", "basis"]) },
  }, async (req, reply) => {
    const why = blocked() ?? fotoBlocked(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    const mag = () => { const a = pak(req); if (!a.write) throw fail(403, "Je mag hier alleen kijken"); if (a.file.sha256 !== req.body.basis) throw fail(409, "Dit bestand is intussen ergens anders gewijzigd. Open het opnieuw."); return a.file; };
    const recept = netRecept(req.body.recept), file = mag(); if (!recept) throw fail(400, "Er is nog niets veranderd aan dit plaatje");
    const bron = await lokaal(file), dir = uploadDir(), tmp = path.join(dir, "nieuw"), soort = vorm(file.name);
    try {
      await boundedWork("beeld-groot", 1, () => maakBeeld(bron, recept, "vol", tmp, file.name, soort)).catch((e) => { throw (e as { statusCode?: number }).statusCode ? e : mis(); });
      const size = fs.statSync(tmp).size, sha256 = crypto.createHash("sha256").update(await fs.promises.readFile(tmp)).digest("hex"), vrij = reserveSpace(file.user_id, size);
      try {
        // Vanaf hier zonder wachten: er kan niets tussen komen.
        const nu = mag(), los = req.body.nieuw || !!recept.zwart || !ZELFDE.test(nu.name), kaal = path.parse(nu.name).name;
        const naam = los ? `${kaal} (${recept.zwart ? "zwart gemaakt" : "bewerkt"}).${soort}` : nu.name;
        const r = addFile(tmp, { owner: nu.user_id, parent: nu.parent_id, name: naam, size, sha256 }, !los).file;
        // Een kopie bovenaan hoort in dezelfde omgeving als het origineel.
        const plek = r.id !== nu.id && nu.parent_id === null && nu.user_id === uid(req) ? plekVan(uid(req), "bestand", nu.id) : undefined; if (plek && !plek.vast) zetPlek(uid(req), "bestand", r.id, plek.id);
        return { id: r.id, naam: r.name, nieuw: r.id !== nu.id };
      } finally { vrij(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
