/**
 * Foto's van eerder rechtzetten. Tot versie 1.236 las je cloud de klok van de camera als UTC; zulke foto's staan in Nederland een of twee uur te
 * laat. We kijken ze één keer na. Alleen een foto die precies die verkeerde tijd heeft krijgt de goede (opnametijd.ts); een datum die iemand zelf
 * koos (datum.ts) of die uit een import kwam blijft staan. Wat het eerst was bewaren we, en iedereen kan zijn eigen foto's weer terugzetten.
 */
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db, getSetting, setSetting } from "../db.js";
import { adem } from "../druk.js";
import { lees } from "../meldingen/instellingen.js";
import { fotoVelden, opnameUit } from "./opnametijd.js";

export const FOTOTIJD_FEATURE = "fotos-tijd-v1";
FEATURES.push(FOTOTIJD_FEATURE);
const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FOTOTIJD_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

// ───────── Nakijken, op de achtergrond ─────────

/** `bij`: tot en met deze foto is gekeken. `tot`: de laatste van voordat alle servers het goed deden. `mis`: zo vaak was de volgende er niet. */
interface Stand { bij: number; tot: number; mis?: number }
const GEDULD = 6;
const STAND = "fototijd";
const stand = (): Stand | null => { const s = getSetting(STAND); return s ? JSON.parse(s) as Stand : null; };
const NA = "p.id > ? AND p.id <= ? AND p.is_video = 0";
const over = (s: Stand | null, me?: number) => (s && s.bij >= s.tot ? 0 : db.prepare(`SELECT COUNT(*) FROM photos p WHERE ${NA}${me ? " AND p.user_id = ?" : ""}`).pluck().get(s?.bij ?? 0, s?.tot ?? Number.MAX_SAFE_INTEGER, ...(me ? [me] : [])) as number);
/** Hoeveel foto's nog nagekeken moeten worden, voor Op de achtergrond; null als alles klaar is. */
export const fototijdTeDoen = () => over(stand()) || null;
export const fototijdKlaar = () => { const s = stand(); return !!s && s.bij >= s.tot; };

/** Wie de oude tijden terug wilde, houdt die. */
const oudeTijd = (me: number) => getSetting(`${STAND}:${me}`) === "oud";
/** Zo las je cloud deze klok vroeger: als UTC, of op de klok van een server die ergens anders op stond. */
function vroeger(klok: number) { const d = new Date(klok); return [klok, new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime()]; }

interface Rij { id: number; user_id: number; path: string; filename: string; taken_at: number }
type Recht = Rij & { werd: number };
function zetRecht(r: Recht) {
  const zet = (id: number) => {
    // Koos iemand intussen zelf een datum, dan blijft die.
    const mag = db.prepare("SELECT 1 FROM photos WHERE id = ? AND taken_at = ? AND id NOT IN (SELECT photo_id FROM foto_datums)").get(id, r.taken_at); if (!mag) return;
    db.prepare("INSERT OR REPLACE INTO foto_tijden (photo_id, was, werd) VALUES (?, ?, ?)").run(id, r.taken_at, r.werd);
    if (!oudeTijd(r.user_id)) db.prepare("UPDATE photos SET taken_at = ? WHERE id = ?").run(r.werd, id);
  };
  // Een bewerkte kopie kreeg de tijd van zijn foto mee, maar er staat geen datum meer in.
  const kopie = db.prepare("SELECT id FROM photos WHERE user_id = ? AND taken_at = ? AND filename = ?").pluck().all(r.user_id, r.taken_at, `${path.parse(r.filename).name}-bewerkt.jpg`) as number[];
  for (const id of new Set([r.id, ...kopie])) zet(id);
}

let bezig = false, wachtTot = 0;
export async function drainFototijd(budget = 8000, nu = Date.now()): Promise<number> {
  if (bezig || nu < wachtTot || !runtime.isLeader() || dicht() || fototijdKlaar()) return 0;
  bezig = true;
  try {
    let s = stand();
    // Nu alle servers het goed doen, komen er geen verkeerde meer bij.
    if (!s) setSetting(STAND, JSON.stringify((s = { bij: 0, tot: (db.prepare("SELECT MAX(id) FROM photos").pluck().get() as number | null) ?? 0 })));
    // Uit een foto komen hele seconden; wat dat niet heeft, kwam ergens anders vandaan.
    const rijen = db.prepare(`SELECT p.id, p.user_id, p.path, p.filename, p.taken_at FROM photos p WHERE ${NA} AND p.taken_at % 1000 = 0 AND p.id NOT IN (SELECT photo_id FROM foto_datums) ORDER BY p.id LIMIT 200`).all(s.bij, s.tot) as Rij[];
    const eind = Date.now() + budget, recht: Recht[] = []; let bij = s.bij, mis = s.mis ?? 0;
    for (const r of rijen) {
      await adem();
      if (Date.now() > eind || !runtime.isLeader()) break;
      const file = await ensureLocal(r.path, { stil: true });
      // Is de opslag even weg, dan straks opnieuw. Na een uur is de foto echt kwijt en gaan we verder.
      if (!file && mis < GEDULD) { mis++; wachtTot = nu + 10 * 60_000; break; }
      const o = file ? opnameUit(await fotoVelden(file), lees(r.user_id).tz) : undefined;
      if (o && o.moment !== r.taken_at && vroeger(o.klok).includes(r.taken_at)) recht.push({ ...r, werd: o.moment });
      bij = r.id; if (file) mis = 0;
    }
    if (rijen.length < 200 && bij === (rijen.at(-1)?.id ?? s.bij)) bij = s.tot;
    if (runtime.enabled && !(await runtime.waitDurable())) return 0;
    if (dicht() || !runtime.isLeader()) return 0;
    db.transaction(() => { for (const r of recht) zetRecht(r); setSetting(STAND, JSON.stringify({ bij, tot: s.tot, ...(mis ? { mis } : {}) })); })();
    return recht.length;
  } finally { bezig = false; }
}

// ───────── Zien wat er gebeurde, en terugzetten ─────────

export function fototijdRoutes(app: FastifyInstance) {
  const MIJN = "FROM foto_tijden t JOIN photos p ON p.id = t.photo_id WHERE p.user_id = ? AND p.deleted_at IS NULL AND p.id NOT IN (SELECT photo_id FROM foto_datums)";
  const toon = (me: number) => ({ zone: lees(me).tz, nog: over(stand(), me), oud: oudeTijd(me), aantal: db.prepare(`SELECT COUNT(*) ${MIJN}`).pluck().get(me) as number,
    voorbeelden: db.prepare(`SELECT p.id, p.filename, (p.thumb_path IS NOT NULL) AS has_thumb, t.was, t.werd ${MIJN} ORDER BY t.werd DESC LIMIT 2`).all(me) });

  app.get("/api/photos/tijd", async (req, reply) => { const why = dicht(); return why ? reply.code(503).header("Retry-After", "30").send({ error: why }) : toon(uid(req)); });
  /** `oud`: mijn foto's krijgen de tijd terug die ze eerst hadden; zonder: weer de goede. Een datum die iemand daarna zelf koos blijft staan. */
  app.put<{ Body: { oud: boolean } }>("/api/photos/tijd", { schema: { body: object({ oud: { type: "boolean" } }, ["oud"]) } }, async (req, reply) => {
    const why = dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    const me = uid(req), { oud } = req.body, [van, naar] = oud ? ["werd", "was"] : ["was", "werd"];
    setSetting(`${STAND}:${me}`, oud ? "oud" : "");
    const ids = db.prepare(`SELECT p.id FROM foto_tijden t JOIN photos p ON p.id = t.photo_id WHERE p.user_id = ? AND p.taken_at = t.${van} AND p.id NOT IN (SELECT photo_id FROM foto_datums)`).pluck().all(me) as number[];
    for (let i = 0; i < ids.length; i += 1000) {
      db.prepare(`UPDATE photos SET taken_at = (SELECT ${naar} FROM foto_tijden WHERE photo_id = photos.id) WHERE id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(ids.slice(i, i + 1000)));
      await new Promise<void>((r) => setImmediate(r));
    }
    return toon(me);
  });
}
