/**
 * Een map uit de kluis terug naar Bestanden (web/kluis/terug.js). Het toestel opent elk bestand en stuurt de gewone inhoud hierheen, in dezelfde stukken
 * als waarin het in de kluis staat. Pas als alles er is, gooit het toestel de map in de kluis weg; daar ligt hij dan nog in de prullenbak.
 *
 * Alles mag nog een keer gestuurd worden: valt de verbinding weg, dan komt er niets dubbel. Alle adressen beginnen met /api/kluis, want alleen daar mag de
 * kluis in de app bij.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { blocked, fail, getFile } from "../bestanden/basis.js";
import { isShared } from "../bestanden/delen.js";
import { addFile, childByName, createFolder, freeName, liveFolder, pathOf } from "../bestanden/store.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { netteNaam } from "../import/bestanden.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { reserveSpace, spoolUpload } from "../work.js";

/** Zelfde maat als web/kluis/geheim.js (DEEL), en net zoveel stukken als een bestand in de kluis kan hebben. */
const DEEL = 2 * 1024 ** 2, MAX_DELEN = 500, UUR = 36e5;
const nummer = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };
const tijdelijk = () => path.join(config.dataDir, "tmp");
// Een naam met "bestand-" ervoor ruimt Bestanden na een herstart vanzelf op (cleanUploads).
const begin = (user: number) => ["bestand", "uit", user, ""].join("-"), plek = (user: number, upload: string) => path.join(tijdelijk(), begin(user) + upload);

/** Wat iemand halverwege liet liggen. */
function ruimOp(user: number) {
  for (const d of fs.existsSync(tijdelijk()) ? fs.readdirSync(tijdelijk()) : []) if (d.startsWith(begin(user))) {
    const p = path.join(tijdelijk(), d); if (Date.now() - (fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0) > UUR) fs.rmSync(p, { recursive: true, force: true });
  }
}
/** De map waar iets stond voordat het op slot ging. Niet als die er niet meer is, of als anderen daarin meekijken. */
function vorigePlek(user: number, was?: number): number | null {
  const f = was ? getFile(was) : undefined, ouder = f?.user_id === user && f.parent_id ? getFile(f.parent_id) : undefined;
  return ouder?.is_folder && !ouder.deleted_at && !pathOf(db, ouder.id).some((m) => isShared(m.id)) ? ouder.id : null;
}

export function uitRoutes(app: FastifyInstance) {
  const open = () => { const why = blocked(); if (why) throw fail(503, why); };

  /** Een map maken in `ouder`, of (zonder) op de plek waar map `was` eerst stond. */
  app.post<{ Body: { naam: string; ouder?: number; was?: number } }>("/api/kluis/uit/map", {
    schema: { body: object({ naam: string(1000), ouder: integer(1), was: integer(1) }, ["naam"]) },
  }, async (req) => {
    open(); const me = uid(req), ouder = req.body.ouder ?? vorigePlek(me, req.body.was), naam = netteNaam(req.body.naam); liveFolder(me, ouder);
    // Net gemaakt en nog leeg: dan is dit hetzelfde verzoek nog een keer.
    const er = childByName(me, ouder, naam);
    if (er?.is_folder && er.created > Date.now() - UUR / 6 && !db.prepare("SELECT 1 FROM files WHERE parent_id = ?").get(er.id)) return { id: er.id, naam: er.name };
    const map = createFolder(me, ouder, freeName(me, ouder, naam, true)); if (ouder === null) plaatsNieuw(req, me, "bestand", map.id);
    return { id: map.id, naam: map.name };
  });

  /** Eén stuk van een bestand. */
  app.put<{ Params: { upload: string; n: number }; Body: Buffer }>("/api/kluis/uit/deel/:upload/:n", {
    bodyLimit: DEEL, schema: { params: object({ upload: nummer, n: integer(0, MAX_DELEN - 1) }, ["upload", "n"]) },
  }, async (req) => {
    open(); const me = uid(req), { upload, n } = req.params, data = req.body, dir = plek(me, upload);
    if (!Buffer.isBuffer(data) || !data.length) throw fail(400, "Dit deel is leeg of beschadigd");
    if (!n) ruimOp(me);
    const release = reserveSpace(me, data.length);
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, `${n}.half`), data, { mode: 0o600 }); fs.renameSync(path.join(dir, `${n}.half`), path.join(dir, String(n))); } finally { release(); }
    return { ok: true };
  });

  /** Alle stukken zijn er: het bestand in zijn map zetten (map 0 = bovenaan). Staat er al iets met die naam, dan krijgt het een volgnummer. */
  app.post<{ Params: { upload: string }; Body: { map: number; naam: string; grootte: number; gewijzigd: number } }>("/api/kluis/uit/bestand/:upload", {
    schema: { params: object({ upload: nummer }, ["upload"]), body: object({ map: integer(0), naam: string(1000), grootte: integer(0, MAX_DELEN * DEEL), gewijzigd: integer(0) }, ["map", "naam", "grootte", "gewijzigd"]) },
  }, async (req) => {
    open(); const me = uid(req), { grootte, gewijzigd } = req.body, parent = req.body.map || null, naam = netteNaam(req.body.naam), dir = plek(me, req.params.upload), delen = Math.ceil(grootte / DEEL); liveFolder(me, parent);
    if (delen && !fs.existsSync(dir)) {
      // Al gedaan, of deze server heeft de stukken niet: de cloud is intussen van server gewisseld.
      const { name, ext } = path.parse(naam), er = db.prepare("SELECT id, name FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND is_folder = 0 AND deleted_at IS NULL AND size = ? AND updated = ?").all(me, parent ?? 0, grootte, gewijzigd) as { id: number; name: string }[];
      const f = er.find((x) => x.name === naam || (x.name.startsWith(`${name} (`) && x.name.endsWith(`)${ext}`))); if (f) return { id: f.id, naam: f.name };
      throw fail(409, "De verbinding viel weg. Probeer het opnieuw; wat er al staat wordt overgeslagen.");
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const stukken = Array.from({ length: delen }, (_, n) => path.join(dir, String(n)));
      if (stukken.reduce((s, p) => s + (fs.statSync(p, { throwIfNoEntry: false })?.size ?? -Infinity), 0) !== grootte) throw fail(409, "Dit bestand kwam niet helemaal over. Probeer het opnieuw.");
      const tmp = path.join(dir, "heel"), { size, sha256, release } = await spoolUpload(Readable.from((async function* () { for (const p of stukken) yield await fs.promises.readFile(p); })(), { objectMode: false }), tmp, me);
      try {
        const { file, duplicate } = addFile(tmp, { owner: me, parent, name: naam, size, sha256, updated: gewijzigd });
        if (!duplicate && parent === null) plaatsNieuw(req, me, "bestand", file.id);
        return { id: file.id, naam: file.name };
      } finally { release(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
