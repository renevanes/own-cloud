import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { childByName, createFolder, pathOf } from "../bestanden/store.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { pauze } from "../druk.js";
import { netteNaam } from "../import/bestanden.js";
import { koppeling } from "../koppelingen/index.js";
import { omgevingen, omgevingenBlocked, openOmgeving, plekVan, zetPlek } from "../omgevingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { vrijeRuimte } from "../work.js";
import { blocked, bron, ELDERS_FEATURE, elke, gauw, gdriveRonde, HIER_WEG, LATEN, lezerVan, teDoen, type Bron } from "./index.js";
import { startElders } from "./elders.js";
import { deelAdres } from "./gedeeld.js";
import { GROEPEN, leesKeuze, type Keuze } from "./keuze.js";
import { alleLezers, bijAanmelden, familie, type Lijst } from "./lezer.js";
import { dienst, fout, type Rij } from "../koppelingen/basis.js";
import { lezer as andere } from "../bijhouden/lezer.js";
import { getFile } from "../bestanden/basis.js";

/** Wat er aandacht vraagt of niet meekomt, met waar je het aan herkent in gdrive_ding. */
const LIJSTEN = {
  mis: "mis IS NOT NULL AND mee = 1 AND hier <> 'weg'", hierweg: `mee = 1 AND ${HIER_WEG} IS TRUE`, anders: "hier = 'anders' AND file_id IS NOT NULL", weg: "(weg = 1 OR reden = 'weg') AND gezet IS NOT NULL",
  filter: "reden IN ('filter')", soort: "reden IN ('soort')", dicht: "reden IN ('dicht','groot')", buiten: "reden IN ('buiten')",
} as const;
type Wat = keyof typeof LIJSTEN;
/** Blijft alles bij de dienst staan, dan zegt alleen dit nog iets. */
const BIJ_LATEN: Wat[] = ["filter", "soort", "dicht", "buiten"];
const LATEN_DICHT = "Je servers worden nog bijgewerkt. Bestanden bij de dienst laten staan kan zodra alle dataservers de nieuwste versie draaien.";

/** Onze eigen zinnen, in de taal van wie het leest. */
const zeg = (req: FastifyRequest, s: string | null) => s && vertaalBericht(taalVan(req), s, { los: true });
/** Hoe het ervoor staat. Bij honderdduizend bestanden duurt tellen merkbaar lang; dan geldt de uitkomst even langer. */
const geteld = new Map<string, { tot: number; tel: Record<string, number> }>();
function telling(id: string) {
  const er = geteld.get(id); if (er && er.tot > Date.now()) return er.tel;
  const start = performance.now(), tel = db.prepare(`SELECT COUNT(*) AS gelezen, COALESCE(SUM(mee), 0) AS aantal, COALESCE(SUM(CASE WHEN mee = 1 THEN grootte END), 0) AS bytes,
    COALESCE(SUM(mee = 1 AND gezet IS NOT NULL AND NOT ${HIER_WEG}), 0) AS binnen, COALESCE(SUM(CASE WHEN mee = 1 AND gezet IS NULL AND hier <> 'weg' THEN grootte END), 0) AS nogBytes,
    ${Object.entries(LIJSTEN).map(([n, w]) => `COALESCE(SUM(${w}), 0) AS ${n}`).join(", ")} FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 0`).get(id) as Record<string, number>;
  const duur = performance.now() - start; if (duur < 20) geteld.delete(id); else geteld.set(id, { tot: Date.now() + Math.min(20_000, duur * 50), tel });
  return tel;
}
function toon(req: FastifyRequest, b: Bron & { naam: string; kfout: string | null }) {
  const id = b.koppeling_id, tel = telling(id);
  const { gelezen, aantal, bytes, binnen, nogBytes, ...lijsten } = tel, map = b.map_id === null ? undefined : getFile(b.map_id), er = b.map_id === null ? childByName(b.user_id, null, b.mapnaam) : undefined;
  if (b.laten) for (const w of Object.keys(lijsten)) if (!BIJ_LATEN.includes(w as Wat)) lijsten[w] = 0;
  const plek = b.laten ? plekVan(b.user_id, "elders", id, b.user_id) : map && !map.deleted_at ? plekVan(b.user_id, "bestand", map.id, b.user_id) : undefined;
  return { id, naam: b.naam, wijze: b.laten ? "laten" : "halen", omgeving: plek?.id ?? null, aan: !!b.aan, deelAdres: deelAdres(id), samen: !!andere(b.dienst), elke: elke(b), stil: !!pauze("gdrive"), opnieuwAanmelden: !!b.kfout, fout: zeg(req, b.kfout ?? b.fout), lezen: b.fase === "lijst" || !!b.rekenen, bezig: !!b.aan && teDoen(id), gekeken: b.gekeken, keuze: leesKeuze(b.keuze),
    map: map && !map.deleted_at ? { id: map.id, naam: map.name } : null, mapWeg: b.map_id !== null && !(map && !map.deleted_at), mapnaam: b.mapnaam, mapBestaat: !!er?.is_folder, gelezen, aantal, bytes, binnen, nogBytes, lijsten };
}

export function gdriveRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => {
    if (req.method === "GET") return;
    checkRateLimit(`gdrive:${uid(req)}`, 120);
  });
  /** Na een wijziging tellen we opnieuw. */
  const na = (req: FastifyRequest<{ Params: { id: string } }>) => { geteld.delete(req.params.id); gauw(); return toon(req, eigen(req)); };
  const EIGEN = `SELECT b.*, k.dienst, k.naam, k.fout AS kfout, ${LATEN} AS laten FROM gdrive_bron b JOIN koppelingen k ON k.id = b.koppeling_id WHERE b.user_id = ?`;
  const eigen = (req: FastifyRequest, id = (req.params as { id: string }).id) => {
    const b = db.prepare(`${EIGEN} AND b.koppeling_id = ?`).get(uid(req), id) as (Bron & { naam: string; kfout: string | null }) | undefined;
    if (!b || dienst(b.dienst)?.verborgen) throw fout("Deze koppeling bestaat niet meer", 404);
    const why = req.method === "GET" ? null : blocked(b.dienst); if (why) throw fout(why, 409);
    return b;
  };

  app.get<{ Querystring: { dienst?: string } }>("/api/gdrive", { schema: { querystring: object({ dienst: { enum: alleLezers() } }) } }, async (req) => ({
    reden: zeg(req, blocked(req.query.dienst)), vrij: vrijeRuimte(uid(req)), omgevingen: omgevingen(uid(req)).map(({ id, naam }) => ({ id, naam })),
    // Waar je al bent aangemeld voor agenda's en contacten, en wat je nog kunt koppelen.
    diensten: familie(req.query.dienst ?? "google-drive").flatMap((id) => { const d = dienst(id); return d && !d.elders ? [{ id, naam: zeg(req, d.naam) }] : []; }),
    gekoppeld: (db.prepare("SELECT * FROM koppelingen WHERE user_id = ? AND gelukt IS NOT NULL AND id NOT IN (SELECT koppeling_id FROM gdrive_bron) ORDER BY gemaakt, id").all(uid(req)) as Rij[]).filter((k) => andere(k.dienst) && familie(req.query.dienst ?? "google-drive").includes(k.dienst)).map((k) => ({ id: k.id, naam: k.naam })),
    bronnen: (db.prepare(`${EIGEN} AND k.dienst IN (SELECT value FROM json_each(?)) ORDER BY b.gemaakt, b.koppeling_id`).all(uid(req), JSON.stringify(familie(req.query.dienst ?? "google-drive"))) as Parameters<typeof toon>[1][]).map((b) => toon(req, b)),
  }));

  /** Een koppeling die er al is, voor agenda's en contacten, ook voor bestanden gebruiken. */
  app.post<{ Body: { koppeling: string } }>("/api/gdrive", { schema: { body: object({ koppeling: string(40) }, ["koppeling"]) } }, async (req) => {
    const r = db.prepare("SELECT * FROM koppelingen WHERE id = ? AND user_id = ?").get(req.body.koppeling, uid(req)) as Rij | undefined; if (!r || !alleLezers().includes(r.dienst)) throw fout("Deze koppeling bestaat niet meer", 404);
    const why = blocked(r.dienst); if (why) throw fout(why, 409);
    if (!bron(r.id)) bijAanmelden.klaar(uid(req), r.id);
    return toon(req, eigen(req, r.id));
  });
  /** De mappen in een map van Drive, rechtstreeks van de dienst: zo kun je kiezen voordat alles gelezen is. */
  app.get<{ Params: { id: string }; Querystring: { in?: string } }>("/api/gdrive/:id/mappen", { schema: { querystring: object({ in: string(200) }) } }, async (req) => {
    checkRateLimit(`gdrive-mappen:${uid(req)}`, 120);
    const b = eigen(req), k = koppeling(uid(req), b.koppeling_id), in_ = req.query.in || b.wortel || await lezerVan(b).wortel(k), mappen: { id: string; naam: string }[] = [];
    let blad: string | null = null;
    do { const r: Lijst = await lezerVan(b).lijst(k, blad, { in: in_, mappen: true }); mappen.push(...r.dingen.map((d) => ({ id: d.id, naam: d.name }))); blad = r.blad; } while (blad && mappen.length < 5000);
    return { mappen };
  });
  app.get<{ Params: { id: string }; Querystring: { wat: Wat; vanaf?: number } }>("/api/gdrive/:id/lijst", { schema: { querystring: object({ wat: { enum: Object.keys(LIJSTEN) }, vanaf: integer(0) }, ["wat"]) } }, async (req) => {
    const b = eigen(req), rijen = db.prepare(`SELECT drive_id, naam, mis, reden, grootte, file_id FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 0 AND ${LIJSTEN[req.query.wat]} ORDER BY naam COLLATE NOCASE, drive_id LIMIT 51 OFFSET ?`)
      .all(b.koppeling_id, req.query.vanaf ?? 0) as { naam: string; mis: string | null; reden: string; grootte: number; file_id: number | null }[];
    return { meer: rijen.length > 50, items: rijen.slice(0, 50).map((r) => { const f = r.file_id === null ? undefined : getFile(r.file_id), er = f && !f.deleted_at ? f : undefined; return { naam: r.naam, mis: zeg(req, r.mis), groot: r.reden === "groot", grootte: r.grootte, map: er?.parent_id ?? null, waar: er ? pathOf(db, er.parent_id).map((m) => m.name).join(" / ") : "" }; }) };
  });

  const map = object({ id: string(200), naam: string(1000), aan: { type: "boolean" }, ouders: { type: "array", items: string(200), maxItems: 100 } }, ["id", "naam", "aan", "ouders"]);
  const keuze = object({ alles: { type: "boolean" }, mappen: { type: "array", items: map, maxItems: 500 }, soorten: { type: "array", items: { enum: [...GROEPEN] }, maxItems: GROEPEN.length }, vanaf: { type: ["string", "null"], maxLength: 10 }, max: integer(0) }, ["alles", "mappen", "soorten", "vanaf", "max"]);
  app.put<{ Params: { id: string }; Body: { aan?: boolean; wijze?: "halen" | "laten"; mapnaam?: string; keuze?: Keuze; omgeving?: number } }>("/api/gdrive/:id", { schema: { body: object({ aan: { type: "boolean" }, wijze: { enum: ["halen", "laten"] }, mapnaam: string(80), keuze, omgeving: integer(1) }) } }, async (req) => {
    const b = eigen(req), { keuze: k } = req.body, me = uid(req), leeft = b.map_id !== null && getFile(b.map_id)?.deleted_at === null;
    // Ophalen en daar laten staan gaan niet samen. Wat al binnen is, blijft bij allebei in Bestanden.
    const laten = req.body.aan || req.body.wijze === "halen" ? false : req.body.wijze === "laten" || !!b.laten, aan = laten ? false : req.body.aan;
    if (laten && runtime.featureMissing(ELDERS_FEATURE)) throw fout(LATEN_DICHT, 409);
    if (k?.vanaf && (!/^\d{4}-\d\d-\d\d$/.test(k.vanaf) || Number.isNaN(Date.parse(k.vanaf)))) throw fout("Deze datum kan niet");
    if (k && !k.soorten.length) throw fout("Kies minstens één soort bestand");
    const naam = req.body.mapnaam === undefined ? b.mapnaam : netteNaam(req.body.mapnaam.trim() || b.mapnaam);
    if (!laten && !leeft && childByName(me, null, naam)?.is_folder === 0) throw fout("Er staat al een bestand met deze naam. Kies een andere naam voor de map.");
    const plek = req.body.omgeving; if (plek !== undefined && !omgevingen(me).some((o) => o.id === plek)) throw fout("Deze omgeving bestaat niet meer", 404);
    db.transaction(() => {
      let map_id = b.map_id, nieuw = false;
      // Begint het, of is de map hier weggegooid, dan komt er een. Een map die er al is (van Takeout) vullen we aan.
      if (aan && !leeft) {
        const er = childByName(me, null, naam), f = er ?? createFolder(me, null, naam); nieuw = !er;
        if (b.map_id !== null) db.prepare("UPDATE gdrive_ding SET file_id = NULL, gezet = NULL, hier = '' WHERE koppeling_id = ?").run(b.koppeling_id);
        map_id = f.id;
      }
      if (laten) db.prepare("INSERT INTO gdrive_elders (koppeling_id, user_id, sinds) VALUES (?,?,?) ON CONFLICT(koppeling_id) DO NOTHING").run(b.koppeling_id, me, Date.now());
      else if (b.laten) db.prepare("DELETE FROM gdrive_elders WHERE koppeling_id = ?").run(b.koppeling_id);
      const plekDaar = laten ? plek ?? (b.laten ? undefined : openOmgeving(req, me)) : undefined; if (plekDaar && !omgevingenBlocked()) zetPlek(me, "elders", b.koppeling_id, plekDaar);
      // Gekozen op het scherm. Anders hoort een nieuwe map in de omgeving die open staat.
      const omg = laten ? undefined : plek ?? (nieuw ? openOmgeving(req, me) : undefined); if (omg && map_id !== null && !omgevingenBlocked()) zetPlek(me, "bestand", map_id, omg);
      db.prepare("UPDATE gdrive_bron SET aan = ?, mapnaam = ?, map_id = ?, keuze = ?, rekenen = CASE WHEN ? THEN 1 ELSE rekenen END, wacht = 0, fout = NULL WHERE koppeling_id = ?")
        .run(aan === undefined ? b.aan : aan ? 1 : 0, naam, map_id, k ? JSON.stringify(k) : b.keuze, k || (b.map_id !== null && b.map_id !== map_id) ? 1 : 0, b.koppeling_id);
    })();
    return na(req);
  });
  /** Meteen kijken, ook naar wat eerder niet lukte. */
  app.post<{ Params: { id: string } }>("/api/gdrive/:id/nu", async (req) => {
    const b = eigen(req);
    db.prepare("UPDATE gdrive_ding SET opnieuw = 0 WHERE koppeling_id = ? AND opnieuw > 0").run(b.koppeling_id); db.prepare("UPDATE gdrive_bron SET gekeken = 0, wacht = 0 WHERE koppeling_id = ?").run(b.koppeling_id);
    // Staat het nog niet aan, dan kijken we opnieuw wat er is, zoals een map die iemand net deelde.
    if (!b.aan && !b.laten) db.prepare("UPDATE gdrive_bron SET fase = 'lijst', blad = NULL, token = NULL, pas = pas + 1 WHERE koppeling_id = ? AND fase = 'bij'").run(b.koppeling_id);
    return na(req);
  });
  /** Wat iemand hier weggooide toch weer uit Google halen. */
  app.post<{ Params: { id: string } }>("/api/gdrive/:id/terughalen", async (req) => {
    const b = eigen(req); if (!bron(b.koppeling_id)) throw fout("Deze koppeling bestaat niet meer", 404);
    // Ook de mappen die hier weg zijn: anders weten we niet waar het heen moet.
    db.prepare(`UPDATE gdrive_ding SET hier = '', file_id = NULL, gezet = NULL, opnieuw = 0 WHERE koppeling_id = ? AND ${HIER_WEG}`).run(b.koppeling_id);
    return na(req);
  });
}

export function startGdrive(): () => void {
  const timer = setInterval(() => void gdriveRonde().catch((e) => console.error("bron bijhouden:", (e as Error).message)), 30_000); timer.unref();
  const stop = startElders(); return () => { clearInterval(timer); stop(); };
}
