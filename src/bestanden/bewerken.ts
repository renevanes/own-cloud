/**
 * Een document openen om te bewerken en weer opslaan. Het wijzigen zelf gebeurt in de browser (web/shared/word.js, blad.js en pdfbladen.js);
 * hier letten we erop dat niemand het werk van een ander overschrijft: opslaan kan alleen op de inhoud die je opende.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { spoolUpload } from "../work.js";
import { access } from "./delen.js";
import { addFile, uploadDir } from "./store.js";
import { blocked, fail, type FileRow } from "./basis.js";
import { gezien } from "./gezien.js";

const KAN = /\.(docx|pptx|xlsx|xlsm|pdf|txt|md|csv|log|ini|json|ya?ml)$/i;
/** Groter wordt te traag op een telefoon. */
const MAX = 25 * 1024 ** 2, MAX_PDF = 60 * 1024 ** 2;

registreerOnderdeel({
  id: "pdf", naam: "Pdf bewerken", uitleg: "Pdf's en foto's samenvoegen, bladzijden weghalen of draaien, tekst en je handtekening erop, en stukken zwart maken.",
  voor: ["alleen", "gezin", "vereniging", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", icoon: "schrijf", scherm: true, nodig: "bestanden",
  kan: ["Samenvoegen, splitsen en bladzijden draaien of weghalen", "Tekst en je handtekening erop zetten", "Twee pdf's vergelijken"],
  gegevens: "Het bewerken gebeurt op je eigen toestel. Daarna staat de pdf in je eigen cloud.",
});

export function bewerkenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const pak = (req: FastifyRequest<{ Params: { id: string } }>, schrijven: boolean): { file: FileRow; write: boolean } => {
    const a = access(req.params.id, uid(req));
    if (!a || a.file.deleted_at || a.file.is_folder) throw fail(404, "Dit bestand bestaat niet meer");
    if (schrijven && !a.write) throw fail(403, "Je mag hier alleen kijken");
    if (!KAN.test(a.file.name)) throw fail(400, "Dit soort bestand kun je hier niet bewerken");
    return a;
  };

  /** De inhoud, met in de kop welke inhoud het is en of je mag opslaan. */
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/bewerken", async (req, reply) => {
    const { file, write } = pak(req, false);
    if (file.size > (/\.pdf$/i.test(file.name) ? MAX_PDF : MAX)) throw fail(413, "Dit bestand is te groot om hier te openen. Download het om het te openen.");
    const lokaal = file.path ? await ensureLocal(file.path) : null;
    if (!lokaal) throw fail(404, "De inhoud van dit bestand is nu niet beschikbaar");
    gezien(file, { mens: uid(req) });
    return reply.header("X-Versie", file.sha256!).header("X-Schrijven", write ? "1" : "0").header("Cache-Control", "no-store").type("application/octet-stream").send(fs.createReadStream(lokaal));
  });

  app.post<{ Params: { id: string }; Querystring: { basis: string } }>("/api/bestanden/:id/bewerken", { schema: { querystring: object({ basis: string(64) }, ["basis"]) } }, async (req, reply) => {
    const why = blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    const { file } = pak(req, true), dir = uploadDir();
    try {
      const deel = await req.file();
      if (!deel) throw fail(400, "Er kwam geen inhoud mee");
      const tmp = path.join(dir, "nieuw"), { size, sha256, release } = await spoolUpload(deel.file, tmp, file.user_id);
      try {
        // Vanaf hier zonder wachten: er kan niets tussen komen.
        const nu = pak(req, true).file;
        if (nu.sha256 !== req.query.basis && nu.sha256 !== sha256) throw fail(409, "Dit bestand is intussen ergens anders gewijzigd");
        const r = addFile(tmp, { owner: nu.user_id, parent: nu.parent_id, name: nu.name, size, sha256 }, true).file;
        return { versie: r.sha256, grootte: r.size, gewijzigd: r.updated };
      } finally { release(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
