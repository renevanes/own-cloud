/**
 * Een bijlage uit een mail: bekijken in de app, of bewaren in Bestanden of bij je foto's zonder hem eerst te downloaden.
 * Het verzoek loopt namens het postvak waar het bericht in zit; wat je bewaart, komt altijd bij de mens zelf (persoon()).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { spoolUpload } from "../work.js";
import { access } from "../bestanden/delen.js";
import { addFile, cleanName, liveFolder, uploadDir } from "../bestanden/store.js";
import { bestandErbij } from "../delen/erbij.js";
import { addPhotoFromFile, isMediaFile } from "../photos/store.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { sendContent } from "../bestanden/stuur.js";
import { blocked, fail, type FileRow } from "../bestanden/basis.js";

interface Bijlage { filename: string | null; path: string; size: number; date: number }
type Vraag = { Params: { id: string }; Querystring: { download?: string }; Body: { naar: "bestanden" | "fotos"; map?: number | null } };

/** Een afzender kiest de naam; maak er altijd een geldige bestandsnaam van. */
export function bijlageNaam(naam: string | null): string {
  const schoon = path.basename((naam ?? "").replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  const ext = path.extname(schoon).slice(0, 20);
  let begin = schoon.slice(0, schoon.length - ext.length);
  while (Buffer.byteLength(begin + ext) > 200) begin = [...begin].slice(0, -1).join("");
  try { return cleanName(begin + ext); } catch { return "bijlage"; }
}

export function bijlageRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const vind = (req: FastifyRequest) => {
    const a = db.prepare("SELECT a.filename, a.path, a.size, m.date FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ? AND m.user_id = ?").get((req.params as { id: string }).id, uid(req)) as Bijlage | undefined;
    if (!a) throw fail(404, "Deze bijlage bestaat niet meer");
    return a;
  };

  // Zelfde regels als in Bestanden: alleen veilige soorten worden getoond, de rest is altijd een download.
  app.get<Vraag>("/api/mail/attachments/:id/bekijk/*", async (req, reply) => {
    const a = vind(req);
    return sendContent(req, reply, { path: a.path, name: bijlageNaam(a.filename) } as FileRow, !!req.query.download);
  });

  app.post<Vraag>("/api/mail/attachments/:id/bewaar", {
    schema: { body: object({ naar: { enum: ["bestanden", "fotos"] }, map: { anyOf: [integer(1), { type: "null" }] } }, ["naar"]) },
  }, async (req) => {
    const a = vind(req), ik = persoon(req), naam = bijlageNaam(a.filename), foto = req.body.naar === "fotos", map = req.body.map ?? null;
    if (foto && !isMediaFile(naam)) throw fail(400, "Dit is geen foto of video");
    if (!foto && blocked()) throw fail(503, blocked()!);
    /** Van wie wordt het bestand: in een gedeelde map van de eigenaar van die map. */
    const eigenaar = () => {
      if (foto || map === null) return ik;
      const m = access(map, ik);
      if (!m || m.file.deleted_at) throw fail(404, "Deze map bestaat niet meer");
      if (!m.write) throw fail(403, "Je mag hier alleen kijken");
      liveFolder(m.file.user_id, map);
      return m.file.user_id;
    };
    const owner = eigenaar(), bron = await ensureLocal(a.path);
    if (!bron) throw fail(404, "Deze bijlage is nu niet beschikbaar");
    const dir = foto ? fs.mkdtempSync(path.join(os.tmpdir(), "bijlage-")) : uploadDir();
    try {
      const tmp = path.join(dir, foto ? `foto${path.extname(naam)}` : "0"), { size, sha256, release } = await spoolUpload(fs.createReadStream(bron), tmp, owner);
      try {
        if (foto) {
          // Geen datum in de foto zelf: dan die van het bericht.
          fs.utimesSync(tmp, a.date / 1000, a.date / 1000);
          const r = await addPhotoFromFile(tmp, { filename: naam }, { move: true, userId: ik, reserved: true });
          if (!r.duplicate) plaatsNieuw(req, ik, "foto", r.id);
          return { id: r.id, naam, dubbel: r.duplicate };
        }
        if (eigenaar() !== owner) throw fail(404, "Deze map bestaat niet meer");
        const r = addFile(tmp, { owner, parent: map, name: naam, size, sha256 });
        if (!r.duplicate) { if (map === null) plaatsNieuw(req, ik, "bestand", r.file.id); bestandErbij(r.file.id, ik); }
        return { id: r.file.id, naam: r.file.name, dubbel: r.duplicate };
      } finally { release(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
