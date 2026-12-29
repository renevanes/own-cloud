/** Het label Vertrouwelijk op een bestand of map zetten of eraf halen. Dat kan de eigenaar, en bij een map van een groep een beheerder. */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { access } from "../bestanden/delen.js";
import { fail, type FileRow } from "../bestanden/basis.js";
import { pathOf } from "../bestanden/store.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { deeltNamens } from "../groepen/index.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { LABEL_FEATURE, labelVan, zetLabel } from "./label.js";
import { labelTot, type Sleutel } from "./labellink.js";

logSoorten("delen", { "label-bij": "Label Vertrouwelijk erop gezet", "label-weg": "Label Vertrouwelijk weggehaald" });

/** Voor de lijst in Bestanden. Wie iets met je deelt, zegt niet in welke map het bij hem staat. */
export function labelVeld(f: FileRow, me: number) {
  const l = labelVan(f.id);
  return l ? { vertrouwelijk: l.eigen || f.user_id !== me ? { eigen: l.eigen } : { eigen: false, map: l.naam } } : {};
}
/** Links op dit ding of iets erin die nu niet werken omdat het vertrouwelijk is. */
function stil(f: FileRow): number {
  const nu = Date.now(), links = db.prepare("SELECT user_id, file_id, password_hash, created, expires FROM file_links WHERE user_id = ? AND expires > ?").all(f.user_id, nu) as (Sleutel & { file_id: number })[];
  return links.filter((l) => labelTot(l) <= nu && pathOf(db, l.file_id).some((p) => p.id === f.id)).length;
}

export function labelRoutes(app: FastifyInstance) {
  app.put<{ Params: { id: string }; Body: { vertrouwelijk: boolean } }>("/api/bestanden/:id/label", { schema: { body: object({ vertrouwelijk: { type: "boolean" } }, ["vertrouwelijk"]) } }, async (req) => {
    const me = uid(req), a = access(req.params.id, me), aan = req.body.vertrouwelijk;
    if (!a || a.file.deleted_at) throw fail(404, "Dit bestand of deze map bestaat niet meer");
    if (!a.owner && !deeltNamens(a.file.user_id, me)) throw fail(403, "Dit kan alleen de eigenaar");
    if (runtime.featureMissing(LABEL_FEATURE)) throw fail(503, "Je servers worden nog bijgewerkt. Een label kan zodra alle dataservers de nieuwste versie draaien.");
    const was = labelVan(a.file.id);
    if (!aan && was && !was.eigen) throw fail(409, `Dit is vertrouwelijk door de map ${was.naam}. Haal het label daar weg, of verplaats het eerst.`);
    if (aan !== !!was?.eigen) { zetLabel(a.file, aan); schrijf(me, { soort: aan ? "label-bij" : "label-weg" }); }
    return { ...labelVeld(a.file, me), ...(aan ? { stil: stil(a.file) } : {}) };
  });
}
