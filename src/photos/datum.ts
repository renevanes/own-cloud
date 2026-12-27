/**
 * De datum van een of meer foto's wijzigen: allemaal evenveel opschuiven (de klok van de camera stond verkeerd), of allemaal op hetzelfde moment
 * (gescande foto's). De foto zelf verandert niet. Welke datum een foto eerst had bewaren we, zodat je altijd terug kunt en een import die later nog
 * eens langskomt jouw keuze laat staan.
 */
import type { FastifyInstance } from "fastify";
import { list, object } from "../apiContract.js";
import { uid } from "../auth.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { fotoBlocked } from "./bewerken.js";

export const FOTODATUM_FEATURE = "fotos-datum-v1";
FEATURES.push(FOTODATUM_FEATURE);
const dicht = () => fotoBlocked() ?? (runtime.featureMissing(FOTODATUM_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/** Uit deze tijd is de oudste foto die er bestaat. */
const EERSTE = Date.UTC(1826, 0);
const EIGEN = "id IN (SELECT value FROM json_each(?)) AND user_id = ? AND deleted_at IS NULL";
type Paar = [id: number, moment: number];

/** Eén foto een datum geven, en onthouden wat hij eerst had. Is het weer die eerste, dan is er niets meer te onthouden. */
export function zetFotoDatum(id: number, moment: number) {
  if (!Number.isSafeInteger(moment) || moment < EERSTE) throw fout(400, "Zo oud kan een foto niet zijn");
  if (moment > Date.now() + 864e5) throw fout(400, "Deze datum ligt in de toekomst");
  // Een server die de tabel nog niet kent, zou hier op vastlopen.
  if (runtime.featureMissing(FOTODATUM_FEATURE)) { db.prepare("UPDATE photos SET taken_at = ? WHERE id = ?").run(moment, id); return; }
  db.prepare("INSERT OR IGNORE INTO foto_datums (photo_id, eigen) SELECT id, taken_at FROM photos WHERE id = ? AND taken_at <> ?").run(id, moment);
  db.prepare("UPDATE photos SET taken_at = ? WHERE id = ?").run(moment, id);
  db.prepare("DELETE FROM foto_datums WHERE photo_id = ? AND eigen = ?").run(id, moment);
}

const ids = { ...list({ type: "integer", minimum: 1 }, 1000), minItems: 1 } as const, moment = { type: "integer" } as const;
export function datumRoutes(app: FastifyInstance) {
  /** Van wanneer tot wanneer deze foto's zijn, en van hoeveel de datum al eens is gewijzigd. */
  app.post<{ Body: { ids: number[] } }>("/api/photos/datum/stand", { schema: { body: object({ ids }, ["ids"]) } }, async (req) =>
    db.prepare(`SELECT COUNT(*) AS aantal, MIN(taken_at) AS eerste, MAX(taken_at) AS laatste, COUNT(d.photo_id) AS gewijzigd FROM photos LEFT JOIN foto_datums d ON d.photo_id = photos.id WHERE ${EIGEN}`).get(JSON.stringify(req.body.ids), uid(req)));

  /** `schuif` = zoveel milliseconden later of eerder, `op` = allemaal op dit moment, `eigen` = terug naar de eerste datum. `was` is om het ongedaan te maken. */
  app.post<{ Body: { ids: number[]; schuif?: number; op?: number; eigen?: boolean } }>("/api/photos/datum", {
    schema: { body: object({ ids, schuif: moment, op: moment, eigen: { type: "boolean" } }, ["ids"]) },
  }, async (req) => {
    const why = dicht(); if (why) throw fout(503, why);
    const { schuif, op, eigen } = req.body; if ([schuif, op, eigen || undefined].filter((x) => x !== undefined).length !== 1) throw fout(400, "Kies een datum");
    const rijen = db.prepare(`SELECT id, taken_at AS nu, d.eigen FROM photos LEFT JOIN foto_datums d ON d.photo_id = photos.id WHERE ${EIGEN}`).all(JSON.stringify(req.body.ids), uid(req)) as { id: number; nu: number; eigen: number | null }[], was: Paar[] = [];
    db.transaction(() => {
      for (const r of rijen) { const naar = eigen ? r.eigen ?? r.nu : op ?? r.nu + schuif!; if (naar !== r.nu) { zetFotoDatum(r.id, naar); was.push([r.id, r.nu]); } }
    })();
    return { ok: true, was, ander: new Set(req.body.ids).size - rijen.length };
  });

  /** Ongedaan maken: elke foto terug naar het moment dat hij had. */
  app.post<{ Body: { was: Paar[] } }>("/api/photos/datum/terug", {
    schema: { body: object({ was: { type: "array", minItems: 1, maxItems: 1000, items: { type: "array", minItems: 2, maxItems: 2, items: moment } } }, ["was"]) },
  }, async (req) => {
    const why = dicht(); if (why) throw fout(503, why);
    const van = new Map(req.body.was), mijn = db.prepare(`SELECT id FROM photos WHERE ${EIGEN}`).pluck().all(JSON.stringify([...van.keys()]), uid(req)) as number[];
    db.transaction(() => { for (const id of mijn) zetFotoDatum(id, van.get(id)!); })();
    return { ok: true, aantal: mijn.length };
  });
}
