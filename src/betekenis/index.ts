/**
 * Notities zoeken op betekenis: "cadeau voor mijn vader" vindt ook de notitie "Ideeën voor papa's verjaardag". Helemaal op de eigen
 * server. Van elk stuk tekst bewaren we 384 getallen, een zoekvraag geeft er ook 384; lijken die genoeg op elkaar, dan gaat het over
 * hetzelfde. De eigenaar zet het aan, want het vraagt ruimte en rekentijd. Uitzetten wist de getallen en het model.
 * Wat in de Kluis staat kan de server niet lezen en doet dus niet mee.
 */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { geheugen } from "../assistent/modellen.js";
import { requireAuth, uid } from "../auth.js";
import { zwaarRonde } from "../druk.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { getUser } from "../users.js";
import { maakOphaler } from "../zoekmodel/ophalen.js";
import { GeenRuimte, maakProces } from "../zoekmodel/proces.js";
import { notitieAccessSql } from "../delen/toegang.js";

export const BETEKENIS_FEATURE = "betekenis-v1";
FEATURES.push(BETEKENIS_FEATURE);
/**
 * Vanaf deze overeenkomst telt een notitie mee, en nooit veel zwakker dan de beste. Gemeten met Betekenis-proef: twee van de drie vragen
 * in andere woorden vinden zo de goede notitie, en een vraag waar niets bij hoort geeft niets.
 */
export const GRENS = 0.82, MARGE = 0.02;
const NODIG = 350, STUK = 700, STUKKEN = 60, HOOGUIT = 5;
/** Even wachten tot je uitgeschreven bent: een notitie wordt tijdens het typen om de seconde bewaard. */
const RUST = 60_000;

export const model = maakOphaler<"tekst" | "woorden">({ json: "tekstzoeken.json", setting: "notitie_betekenis", map: "tekst-model", totaal: 1700,
  krap: "Deze server heeft te weinig geheugen om notities op betekenis te doorzoeken", log: "notitie-betekenis" });
const proces = maakProces<"tekst">(new URL("./kind", import.meta.url), model.bestanden, { tekst: NODIG });
export type Rekenen = (soort: "vraag" | "stuk", tekst: string) => Promise<Float32Array>;
let reken: Rekenen = (soort, tekst) => proces.vraag("tekst", { soort, tekst }), nagebootst = false;
/** Voor tests: zonder het echte model. */
export function zetRekenen(r: Rekenen) { reken = r; nagebootst = true; }

const bruikbaar = () => model.aan() && (nagebootst || model.klaar());
const schrijfbaar = () => runtime.isLeader() && !runtime.featuresBlocked() && !runtime.featureMissing(BETEKENIS_FEATURE);
const inpakken = (v: Float32Array) => Buffer.from(Int8Array.from(v, (x) => Math.max(-127, Math.min(127, Math.round(x * 254)))).buffer).toString("base64");

/** Een notitie in stukken van ongeveer 700 tekens, geknipt op een regel of zin. De titel gaat met elk stuk mee. */
export function stukken(titel: string, tekst: string): string[] {
  const uit: string[] = []; let rest = tekst.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  while (rest && uit.length < STUKKEN) {
    let tot = rest.length;
    if (tot > STUK) { const s = rest.slice(0, STUK), k = Math.max(s.lastIndexOf("\n"), s.lastIndexOf(". ") + 1, s.lastIndexOf("? ") + 1); tot = k > STUK / 2 ? k : Math.max(s.lastIndexOf(" "), STUK / 2); }
    uit.push(rest.slice(0, tot).trim()); rest = rest.slice(tot).trim();
  }
  return (uit.length ? uit : [""]).map((s) => [titel.trim(), s].filter(Boolean).join("\n")).filter((s) => /\p{L}{2}/u.test(s));
}

// ───────── Lezen, op de achtergrond ─────────

/** Hoeveel notities nog gelezen moeten worden, voor het scherm Op de achtergrond; null als het uit staat. */
export const notitiesTeLezen = () => (model.aan() ? db.prepare("SELECT COUNT(*) FROM user_notes n WHERE deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM notitie_betekenis b WHERE b.note_id = n.id AND b.versie = n.updated AND b.model = ?)").pluck().get(model.MODEL.id) as number : null);
let bezig = false, pauzeTot = 0;
export async function leesNotities(budget = 8000, nu = Date.now()): Promise<number> {
  if (bezig || !schrijfbaar() || !model.aan()) return 0;
  bezig = true; let n = 0;
  try {
    if (!nagebootst) await model.haalModel();
    if (!bruikbaar() || Date.now() < pauzeTot) return 0;
    const eind = Date.now() + budget;
    const rijen = db.prepare(`SELECT id, title, body, updated FROM user_notes n WHERE deleted_at IS NULL AND updated <= ?
      AND NOT EXISTS (SELECT 1 FROM notitie_betekenis b WHERE b.note_id = n.id AND b.versie = n.updated AND b.model = ?) ORDER BY updated DESC LIMIT 60`).all(nu - RUST, model.MODEL.id) as { id: number; title: string; body: string; updated: number }[];
    for (const r of rijen) {
      if (Date.now() > eind) break;
      const v: string[] = [];
      try { for (const s of stukken(r.title, r.body)) v.push(inpakken(await reken("stuk", s))); }
      catch (e) { if (e instanceof GeenRuimte) { pauzeTot = Date.now() + 5 * 60_000; break; } v.length = 0; console.error("notitie-betekenis:", (e as Error).message); }
      if (runtime.enabled && !(await runtime.waitDurable())) break;
      if (!schrijfbaar() || !model.aan()) break; // tijdens het rekenen uitgezet
      db.transaction(() => {
        // Intussen gewijzigd of weg: dan komt hij de volgende ronde weer langs, of niet meer.
        if (!db.prepare("SELECT 1 FROM user_notes WHERE id = ? AND updated = ?").get(r.id, r.updated)) return;
        db.prepare("DELETE FROM notitie_betekenis WHERE note_id = ?").run(r.id);
        const zet = db.prepare("INSERT INTO notitie_betekenis (note_id, stuk, versie, model, vector) VALUES (?,?,?,?,?)");
        (v.length ? v : [""]).forEach((x, i) => zet.run(r.id, i, r.updated, model.MODEL.id, x));
      })();
      n++;
    }
  } finally { bezig = false; }
  return n;
}

// ───────── Zoeken ─────────

const vragen = new Map<string, Promise<Float32Array | null>>();
function vraagVector(vraag: string): Promise<Float32Array | null> {
  let v = vragen.get(vraag);
  if (!v) {
    v = reken("vraag", vraag).catch((e) => { vragen.delete(vraag); if (!(e instanceof GeenRuimte)) console.error("notitie-betekenis:", (e as Error).message); return null; });
    vragen.set(vraag, v); if (vragen.size > 200) vragen.delete(vragen.keys().next().value!);
  }
  return v;
}

/** Nummers van notities die over hetzelfde gaan als de vraag, de beste eerst. Leeg als het uit staat of nu niet kan. */
export async function notitiesOver(me: number, vraag: string): Promise<number[]> {
  const zin = vraag.replace(/\s+/g, " ").trim().slice(0, 300);
  if (zin.length < 4 || !/\p{L}{3}/u.test(zin) || !bruikbaar()) return [];
  const rijen = db.prepare(`SELECT b.note_id AS id, b.vector FROM notitie_betekenis b JOIN user_notes n ON n.id = b.note_id WHERE b.model = ? AND b.vector <> '' AND n.deleted_at IS NULL AND ${notitieAccessSql("n")}`);
  if (!rijen.get(model.MODEL.id, me, me)) return [];
  const v = await vraagVector(zin); if (!v) return [];
  const beste = new Map<number, number>();
  for (const r of rijen.iterate(model.MODEL.id, me, me) as Iterable<{ id: number; vector: string }>) {
    const x = new Int8Array(Buffer.from(r.vector, "base64")); let s = 0, l = 0;
    for (let i = 0; i < v.length; i++) { s += v[i] * x[i]; l += x[i] * x[i]; }
    s /= Math.sqrt(l) || 1; if (s >= GRENS && s > (beste.get(r.id) ?? 0)) beste.set(r.id, s);
  }
  const l = [...beste].sort((a, b) => b[1] - a[1]); return l.filter((x) => x[1] >= l[0][1] - MARGE).slice(0, HOOGUIT).map((x) => x[0]);
}
/** Hetzelfde, maar niet langer dan `ms` wachten: het model moet soms eerst laden. */
export const notitiesOverBinnen = (me: number, vraag: string, ms: number): Promise<number[]> =>
  Promise.race([notitiesOver(me, vraag).catch(() => []), new Promise<number[]>((klaar) => { setTimeout(klaar, ms, []).unref(); })]);
/** Op een kleine server past het zoekmodel niet naast het taalmodel van de assistent. */
export const maakPlaats = () => { if (geheugen().totaal < 6000) proces.stop(); };

export function betekenisRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/betekenis", async (req) => {
    const me = uid(req), tel = (extra: string, ...x: unknown[]) => db.prepare(`SELECT COUNT(*) FROM user_notes n WHERE user_id = ? AND deleted_at IS NULL ${extra}`).pluck().get(me, ...x) as number;
    return { ...(bruikbaar() ? { stand: "klaar" as const } : model.stand()), eigenaar: !!getUser(me)?.owner, past: model.past(), grootte: model.grootte,
      totaal: tel(""), gelezen: tel("AND EXISTS (SELECT 1 FROM notitie_betekenis b WHERE b.note_id = n.id AND b.model = ?)", model.MODEL.id) };
  });
  // Alleen de eigenaar (apiContract.ts): het kost ruimte en rekentijd op de server.
  app.put<{ Body: { aan: boolean } }>("/api/betekenis", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req, reply) => {
    const why = runtime.featuresBlocked() ?? (runtime.featureMissing(BETEKENIS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    model.zet(req.body.aan); pauzeTot = 0;
    if (!req.body.aan) { proces.stop(); vragen.clear(); db.prepare("DELETE FROM notitie_betekenis").run(); } else ronde();
    return model.stand();
  });
  const ronde = () => void zwaarRonde("notities", () => leesNotities()).catch((e) => console.error("notitie-betekenis:", (e as Error).message)), timer = setInterval(ronde, 10_000);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); model.stopOphalen(); proces.stop(); });
}
