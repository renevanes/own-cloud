/** Het archief van Bestanden: vooraf zien wat het oplevert, archiveren, terughalen, en wat er nu in staat (web/features/archief.js). */
import type { FastifyInstance } from "fastify";
import { integer, list, object } from "../../apiContract.js";
import { uid } from "../../auth.js";
import { clusterService } from "../../cluster/routes.js";
import { db } from "../../db.js";
import { zwaarRonde } from "../../druk.js";
import { ernaast } from "../../leesdraad.js";
import { PER_KEER, archiveer, vooraf, type Door, type Wijze } from "./index.js";
import { kanArchief, terugKost } from "./kan.js";
import { beeldRonde, haalTerug, lopend, uitArchief } from "./terug.js";

const IDS = list(integer(1), PER_KEER), HOUD = list(integer(1), 5000), pad = "/api/bestanden/archief";

export function archiefRoutes(app: FastifyInstance) {
  /** Alles wat deze gebruiker archiveerde. Per map of bestand waar de keuze op staat. */
  app.get(pad, async (req) => {
    const me = uid(req), svc = clusterService(), kan = kanArchief(svc);
    const items = db.prepare(`SELECT f.id, f.name AS naam, f.is_folder AS isMap, f.parent_id AS map, v.wijze, a.sinds, a.door FROM opslag_vast v JOIN files f ON f.id = v.file_id LEFT JOIN opslag_archief a ON a.file_id = v.file_id
      WHERE v.user_id = ? AND v.wijze IN ('archief', 'diep') AND f.deleted_at IS NULL ORDER BY a.sinds DESC, f.id LIMIT 200`).all(me) as { id: number; naam: string; isMap: number; map: number | null; wijze: Wijze; sinds: number | null; door: Door | null }[];
    // Hoeveel erin zit, zonder wat daaronder een eigen keuze heeft.
    const maten = items.length ? await ernaast(`WITH RECURSIVE t(wortel, id) AS (SELECT value, value FROM json_each(?) UNION ALL SELECT t.wortel, f.id FROM files f JOIN t ON f.user_id = ? AND f.parent_id = t.id WHERE f.deleted_at IS NULL AND f.id NOT IN (SELECT file_id FROM opslag_vast))
      SELECT t.wortel, COUNT(*), COALESCE(SUM(f.size), 0) FROM t JOIN files f ON f.id = t.id WHERE f.is_folder = 0 GROUP BY t.wortel`).raw<[number, number, number]>().all(JSON.stringify(items.map((i) => i.id)), me) : [];
    const per = new Map(maten.map(([id, aantal, bytes]) => [id, { aantal, bytes }]));
    return { kan, terugKost: svc && kan.diep ? terugKost(svc) : null, items: items.map((i) => ({ ...i, isMap: !!i.isMap, ...(per.get(i.id) ?? { aantal: 0, bytes: 0 }) })), terug: lopend(me) };
  });
  app.post<{ Body: { ids: number[]; houd?: number[] } }>(`${pad}/vooraf`, { schema: { body: object({ ids: IDS, houd: HOUD }, ["ids"]) } }, async (req) => vooraf(uid(req), req.body.ids, req.body.houd));
  app.post<{ Body: { ids: number[]; wijze: Wijze; ook?: boolean; houd?: number[] } }>(pad, { schema: { body: object({ ids: IDS, wijze: { enum: ["archief", "diep"] }, ook: { type: "boolean" }, houd: HOUD }, ["ids", "wijze"]) } },
    async (req) => {
      const uit = await archiveer(uid(req), req.body.ids, req.body.wijze, { ook: req.body.ook, houd: req.body.houd });
      if (req.body.wijze === "diep") void zwaarRonde("kleinefotos", () => beeldRonde()).catch((e) => console.error("voorbeelden voor het archief:", (e as Error).message));
      return uit;
    });
  /** `blijvend`: hoort niet meer in het archief. Anders komt het alleen even terug om te openen. */
  app.post<{ Body: { ids: number[]; blijvend?: boolean } }>(`${pad}/terug`, { schema: { body: object({ ids: IDS, blijvend: { type: "boolean" } }, ["ids"]) } }, async (req) => (req.body.blijvend ? uitArchief(uid(req), req.body.ids) : haalTerug(uid(req), req.body.ids)));
}
