/**
 * Een map uit de kluis terug naar Bestanden (web/kluis/terug.js). Het toestel opent elk bestand en stuurt de gewone inhoud hierheen, in dezelfde stukken
 * als waarin het in de kluis staat. Pas als alles er is, gooit het toestel de map in de kluis weg; daar ligt hij dan nog in de prullenbak.
 *
 * Alles mag nog een keer gestuurd worden: valt de verbinding weg, dan komt er niets dubbel. Alle adressen beginnen met /api/kluis, want alleen daar mag de
 * kluis in de app bij.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { blocked, fail, getFile } from "../bestanden/basis.js";
import { isShared } from "../bestanden/delen.js";
import { addFile, childByName, createFolder, freeName, liveFolder, pathOf } from "../bestanden/store.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { netteNaam } from "../import/bestanden.js";
import { kluismapVan, laatStaan } from "./plek.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { reserveSpace } from "../work.js";

/** Zelfde maat als web/kluis/geheim.js (DEEL), en net zoveel stukken als een bestand in de kluis kan hebben. */
const DEEL = 2 * 1024 ** 2, MAX_DELEN = 500, UUR = 36e5;
const nummer = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" };

/** Wat er onderweg is: per gebruiker en upload één bestand, met een naam die de server zelf kiest, en hoe groot elk stuk was. */
const onderweg = new Map<string, { file: string; delen: Map<number, number>; laatst: number }>();
const sleutel = (user: number, upload: string) => `${user} ${upload}`;
/** Wat iemand halverwege liet liggen. Na een herstart doet Bestanden dat (cleanUploads), aan het begin van de naam te zien. */
function ruimOp() {
  for (const [k, u] of onderweg) if (Date.now() - u.laatst > UUR) { onderweg.delete(k); fs.rmSync(u.file, { force: true }); }
}
async function som(file: string) {
  const hash = crypto.createHash("sha256"); for await (const stuk of fs.createReadStream(file)) hash.update(stuk as Buffer); return hash.digest("hex");
}
/** De map waar iets stond voordat het op slot ging. Niet als die er niet meer is, als anderen daarin meekijken, of als het een Kluismap is. */
function vorigePlek(user: number, was?: number): number | null {
  const f = was ? getFile(was) : undefined, ouder = f?.user_id === user && f.parent_id ? getFile(f.parent_id) : undefined;
  return ouder?.is_folder && !ouder.deleted_at && !pathOf(db, ouder.id).some((m) => isShared(m.id)) && !kluismapVan(user, ouder.id) ? ouder.id : null;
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

  /** Waar stond bestand `id` voordat het op slot ging? 0 = bovenaan. */
  app.get<{ Params: { id: number } }>("/api/kluis/uit/plek/:id", { schema: { params: object({ id: integer(1) }, ["id"]) } }, async (req) => {
    const id = vorigePlek(uid(req), req.params.id); return { id: id ?? 0, naam: id ? getFile(id)!.name : "" };
  });

  /** Eén stuk van een bestand, meteen op zijn plek. */
  app.put<{ Params: { upload: string; n: number }; Body: Buffer }>("/api/kluis/uit/deel/:upload/:n", {
    bodyLimit: DEEL, schema: { params: object({ upload: nummer, n: integer(0, MAX_DELEN - 1) }, ["upload", "n"]) },
  }, async (req) => {
    open(); const me = uid(req), k = sleutel(me, req.params.upload), n = req.params.n, data = req.body;
    if (!Buffer.isBuffer(data) || !data.length) throw fail(400, "Dit deel is leeg of beschadigd");
    ruimOp(); const release = reserveSpace(me, data.length);
    try {
      const u = onderweg.get(k) ?? { file: path.join(config.dataDir, "tmp", `bestand-uit-${crypto.randomBytes(8).toString("hex")}`), delen: new Map<number, number>(), laatst: 0 };
      fs.mkdirSync(path.dirname(u.file), { recursive: true });
      const fd = fs.openSync(u.file, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
      try { for (let at = 0; at < data.length;) at += fs.writeSync(fd, data, at, data.length - at, n * DEEL + at); } finally { fs.closeSync(fd); }
      u.delen.set(n, data.length); u.laatst = Date.now(); onderweg.set(k, u);
    } finally { release(); }
    return { ok: true };
  });

  /** Alle stukken zijn er: het bestand in zijn map zetten (map 0 = bovenaan). Staat er al iets met die naam, dan krijgt het een volgnummer. */
  app.post<{ Params: { upload: string }; Body: { map: number; naam: string; grootte: number; gewijzigd: number } }>("/api/kluis/uit/bestand/:upload", {
    schema: { params: object({ upload: nummer }, ["upload"]), body: object({ map: integer(0), naam: string(1000), grootte: integer(0, MAX_DELEN * DEEL), gewijzigd: integer(0) }, ["map", "naam", "grootte", "gewijzigd"]) },
  }, async (req) => {
    open(); const me = uid(req), k = sleutel(me, req.params.upload), { grootte, gewijzigd } = req.body, parent = req.body.map || null, naam = netteNaam(req.body.naam); liveFolder(me, parent);
    if (kluismapVan(me, parent)) throw fail(409, "Dit is een Kluismap. Kies een gewone map in Bestanden.");
    const aantal = Math.ceil(grootte / DEEL), u = onderweg.get(k); onderweg.delete(k);
    if (aantal && !u) {
      // Al gedaan, of deze server heeft de stukken niet: de cloud is intussen herstart of van server gewisseld.
      const { name, ext } = path.parse(naam), er = db.prepare("SELECT id, name FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND is_folder = 0 AND deleted_at IS NULL AND size = ? AND updated = ?").all(me, parent ?? 0, grootte, gewijzigd) as { id: number; name: string }[];
      const f = er.find((x) => x.name === naam || (x.name.startsWith(`${name} (`) && x.name.endsWith(`)${ext}`))); if (f) { laatStaan(me, [f.id]); return { id: f.id, naam: f.name }; }
      throw fail(409, "De verbinding viel weg. Probeer het opnieuw; wat er al staat wordt overgeslagen.");
    }
    const file = u?.file ?? path.join(config.dataDir, "tmp", `bestand-uit-${crypto.randomBytes(8).toString("hex")}`);
    try {
      for (let n = 0; n < aantal; n++) if (u!.delen.get(n) !== Math.min(DEEL, grootte - n * DEEL)) throw fail(409, "Dit bestand kwam niet helemaal over. Probeer het opnieuw.");
      if ((u?.delen.size ?? 0) !== aantal) throw fail(409, "Dit bestand kwam niet helemaal over. Probeer het opnieuw.");
      if (!u) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "", { mode: 0o600 }); }
      fs.truncateSync(file, grootte);
      const release = reserveSpace(me, grootte);
      try {
        const { file: f, duplicate } = addFile(file, { owner: me, parent, name: naam, size: grootte, sha256: await som(file), updated: gewijzigd });
        if (!duplicate && parent === null) plaatsNieuw(req, me, "bestand", f.id);
        laatStaan(me, [f.id]); // hier koos iemand zelf voor Bestanden
        return { id: f.id, naam: f.name };
      } finally { release(); }
    } finally { fs.rmSync(file, { force: true }); }
  });
}
