/**
 * De back-up van René Tools die al in je cloud staat (src/appbackups), voor de Wachtwoordkluis. Hij is versleuteld met het wachtwoord van de back-up; het
 * toestel haalt de paar stukjes op die het nodig heeft en opent ze zelf (web/kluis/wachtwoord/binnen/tools.js). De server ziet dat wachtwoord nooit.
 *
 * De adressen beginnen met /api/kluis, want alleen daar mag de kluis in de app bij.
 */
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";

const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export function toolsBackupRoutes(app: FastifyInstance) {
  /** De nieuwste complete back-ups. Tools zet "_deels" in de naam als het maken werd afgebroken. */
  app.get("/api/kluis/tools", async (req) => ({
    backups: (db.prepare("SELECT id, pad, grootte, gewijzigd FROM appbackups WHERE user_id = ? AND klaar = 1 AND dicht = 1 AND deleted_at IS NULL AND pad LIKE '%.rtb' ORDER BY gewijzigd DESC LIMIT 20").all(uid(req)) as { id: string; pad: string; grootte: number; gewijzigd: number }[])
      .map(({ pad, ...b }) => ({ ...b, naam: pad.split("/").at(-1)! })).filter((b) => /^backup-/.test(b.naam) && !/_deels/.test(b.naam)).slice(0, 5),
  }));
  app.get<{ Params: { id: string; n: number } }>("/api/kluis/tools/:id/:n", { schema: { params: object({ id: string(36), n: integer(0) }, ["id", "n"]) } }, async (req, reply) => {
    const pad = db.prepare("SELECT d.path FROM appbackup_delen d JOIN appbackups b ON b.id = d.item_id WHERE b.id = ? AND b.user_id = ? AND b.deleted_at IS NULL AND d.n = ?").pluck().get(req.params.id, uid(req), req.params.n) as string | undefined;
    const hier = pad ? await ensureLocal(pad, { stil: true }) : null; if (!hier) throw fail(404, "Deze back-up is nu niet beschikbaar");
    return reply.type("application/octet-stream").header("Cache-Control", "no-store").send(await fs.promises.readFile(hier));
  });
}
