/**
 * Foto's zoeken op wat erop staat ("strand", "taart met kaarsjes"), helemaal op de eigen server en in gewoon Nederlands.
 *
 * Van elke foto bewaren we 768 getallen; een zoekzin geeft er ook 768. Lijken die genoeg op elkaar, dan laat de foto zien wat je
 * zoekt. Het model herkent geen personen (dat is faces/) en maakt geen tekst. De eigenaar van de cloud zet het aan, want het
 * vraagt schijfruimte en rekentijd; past het niet op de server, dan kan het niet aan. Uitzetten wist de getallen en het model.
 */
import type { FastifyInstance } from "fastify";
import { db } from "../../db.js";
import { requireAuth, uid } from "../../auth.js";
import { object } from "../../apiContract.js";
import { ensureLocal } from "../../blobs.js";
import { zwaarRonde } from "../../druk.js";
import { runtime } from "../../cluster/runtime.js";
import { beeld, fotoRij } from "../beeld.js";
import { getUser } from "../../users.js";
import { aan, grootte, haalModel, klaar, MODEL, past, stand, stopOphalen, zet } from "./model.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { naarEngels } from "./woorden.js";
import { GeenRuimte, model, stopProces, type Kijker } from "./proces.js";
import { photoAccessSql } from "../../delen/toegang.js";

export const INHOUD_FEATURE = "foto-inhoud-v1";
/** Vanaf deze overeenkomst tonen we een foto, gemeten met scripts/fotozoek-proef.ts; en nooit veel zwakker dan de beste. */
export const GRENS = 0.08, MARGE = 0.045;
const MAX_RESULTAAT = 500;

let kijker: Kijker = model, nagebootst = false;
/** Voor tests: zonder het echte model. */
export function zetKijker(k: Kijker) { kijker = k; nagebootst = true; }
const bruikbaar = () => aan() && (nagebootst || klaar());
const schrijfbaar = () => runtime.isLeader() && !runtime.featuresBlocked() && !runtime.featureMissing(INHOUD_FEATURE);

// ───────── Bewaren ─────────

const inpakken = (v: Float32Array) => Buffer.from(Int8Array.from(v, (x) => Math.max(-127, Math.min(127, Math.round(x * 254)))).buffer).toString("base64");
/** Per eigenaar in het geheugen: uit de database lezen is te traag bij elke letter die je typt. */
interface Voorraad { ids: number[]; vectoren: Int8Array[]; lengtes: number[]; stand: string; op: number }
const voorraad = new Map<number, Voorraad>();
function vectorenVan(userId: number): Voorraad {
  const s = db.prepare("SELECT COUNT(*) || ':' || COALESCE(MAX(updated), 0) FROM foto_inhoud WHERE user_id = ?").pluck().get(userId) as string;
  let v = voorraad.get(userId);
  if (v?.stand !== s) {
    v = { ids: [], vectoren: [], lengtes: [], stand: s, op: 0 };
    for (const r of db.prepare("SELECT photo_id, vector FROM foto_inhoud WHERE user_id = ? AND model = ? AND vector <> ''").iterate(userId, MODEL.id) as Iterable<{ photo_id: number; vector: string }>) {
      const b = Buffer.from(r.vector, "base64"), x = new Int8Array(b); let n = 0; for (const y of x) n += y * y;
      v.ids.push(r.photo_id); v.vectoren.push(x); v.lengtes.push(Math.sqrt(n) || 1);
    }
    voorraad.set(userId, v);
  }
  v.op = Date.now();
  return v;
}
const vergeetOude = () => { for (const [u, v] of voorraad) if (Date.now() - v.op > 10 * 60_000) voorraad.delete(u); };

// ───────── Bekijken, op de achtergrond ─────────

/** Hoeveel foto's nog bekeken moeten worden, voor het scherm Op de achtergrond; null als het uit staat. */
export const fotosTeZien = () => (aan() ? db.prepare("SELECT COUNT(*) FROM photos p WHERE p.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM foto_inhoud i WHERE i.photo_id = p.id AND i.model = ?)").pluck().get(MODEL.id) as number : null);
let bezig = false, pauzeTot = 0;
export async function drainInhoud(budget = 8000): Promise<number> {
  vergeetOude();
  if (bezig || !schrijfbaar() || !aan()) return 0;
  bezig = true;
  let n = 0;
  try {
    if (!nagebootst) await haalModel();
    if (!bruikbaar() || Date.now() < pauzeTot) return 0;
    const eind = Date.now() + budget;
    const rijen = db.prepare(`SELECT p.id, p.user_id, p.thumb_path FROM photos p LEFT JOIN foto_inhoud i ON i.photo_id = p.id AND i.model = ?
      WHERE i.photo_id IS NULL AND p.deleted_at IS NULL ORDER BY p.taken_at DESC LIMIT 60`).all(MODEL.id) as { id: number; user_id: number; thumb_path: string | null }[];
    for (const p of rijen) {
      if (Date.now() > eind || !schrijfbaar() || !aan()) break;
      let v: Float32Array | undefined;
      try {
        // Het voorbeeldplaatje (480 pixels) is groter dan wat het model ziet: sneller dan het origineel, en het werkt ook voor video en HEIC.
        const bestand = p.thumb_path ? await ensureLocal(p.thumb_path) : (await beeld(fotoRij(p.id)!, "mini", { zonderBewerking: true }))?.file;
        if (bestand) v = await kijker.foto(bestand);
      } catch (e) { if (e instanceof GeenRuimte) { pauzeTot = Date.now() + 5 * 60_000; break; } }
      if (runtime.enabled && !(await runtime.waitDurable())) break;
      // Tijdens het kijken kan het uitgezet zijn, of de foto weg.
      if (!schrijfbaar() || !aan() || getUser(p.user_id)?.status !== "active") continue;
      db.prepare("INSERT OR REPLACE INTO foto_inhoud (photo_id, user_id, model, vector, updated) SELECT id, user_id, ?, ?, ? FROM photos WHERE id = ?").run(MODEL.id, v ? inpakken(v) : "", Date.now(), p.id);
      n++;
    }
  } finally { bezig = false; }
  return n;
}

// ───────── Zoeken ─────────

/** Laatst gezochte zinnen: wie terugbladert of verder typt, hoeft niet te wachten. */
const zinnen = new Map<string, Promise<Float32Array | null>>();
function zinVector(zin: string): Promise<Float32Array | null> {
  let z = zinnen.get(zin);
  if (!z) {
    z = kijker.zin(zin).catch((e) => { zinnen.delete(zin); if (!(e instanceof GeenRuimte)) console.error("foto's op inhoud:", (e as Error).message); return null; });
    zinnen.set(zin, z);
    if (zinnen.size > 200) zinnen.delete(zinnen.keys().next().value!);
  }
  return z;
}

/** Nummers van foto's die laten zien wat er gezocht wordt, de beste eerst. Leeg als het uit staat of nu niet kan. */
export async function fotosMet(me: number, vraag: string): Promise<number[]> {
  const zin = vraag.replace(/\s+/g, " ").trim().slice(0, 200);
  if (zin.length < 3 || !/\p{L}{3}/u.test(zin) || !bruikbaar()) return [];
  const v = await zinVector(taalVoor(me) === "en" ? zin.toLowerCase() : naarEngels(zin));
  if (!v) return [];
  const eigenaars = db.prepare(`SELECT DISTINCT p.user_id FROM photos p WHERE p.deleted_at IS NULL AND ${photoAccessSql("p")}`).pluck().all(me, me, me) as number[];
  const raak: [number, number][] = [];
  for (const e of eigenaars) {
    const { ids, vectoren, lengtes } = vectorenVan(e);
    for (let i = 0; i < ids.length; i++) {
      const x = vectoren[i]; let s = 0; for (let k = 0; k < v.length; k++) s += v[k] * x[k];
      s /= lengtes[i]; if (s >= GRENS) raak.push([ids[i], s]);
    }
  }
  raak.sort((a, b) => b[1] - a[1]);
  const goed = raak.filter((r) => r[1] >= raak[0][1] - MARGE).slice(0, MAX_RESULTAAT).map((r) => r[0]);
  if (!goed.length) return [];
  const mag = new Set(db.prepare(`SELECT p.id FROM photos p WHERE p.id IN (SELECT value FROM json_each(?)) AND p.deleted_at IS NULL AND ${photoAccessSql("p")}`).pluck().all(JSON.stringify(goed), me, me, me) as number[]);
  return goed.filter((id) => mag.has(id));
}

export function inhoudRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/fotozoeken", async (req) => {
    const me = uid(req), tel = (sql: string) => db.prepare(sql).pluck().get(me) as number;
    return { ...(bruikbaar() ? { stand: "klaar" as const } : stand()), eigenaar: !!getUser(me)?.owner, past: past(), grootte,
      totaal: tel("SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NULL"),
      bekeken: tel("SELECT COUNT(*) FROM foto_inhoud i JOIN photos p ON p.id = i.photo_id WHERE i.user_id = ? AND p.deleted_at IS NULL") };
  });
  // Alleen de eigenaar (apiContract.ts): het kost ruimte en rekentijd op de server.
  app.put<{ Body: { aan: boolean } }>("/api/fotozoeken", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req, reply) => {
    const why = runtime.featuresBlocked() ?? (runtime.featureMissing(INHOUD_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    zet(req.body.aan); pauzeTot = 0;
    if (!req.body.aan) { stopProces(); voorraad.clear(); zinnen.clear(); db.prepare("DELETE FROM foto_inhoud").run(); }
    else void drainInhoud().catch((e) => console.error("foto's op inhoud:", (e as Error).message));
    return stand();
  });
  const timer = setInterval(() => void zwaarRonde("fotoinhoud", () => drainInhoud()).catch((e) => console.error("foto's op inhoud:", (e as Error).message)), 10_000);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); stopOphalen(); stopProces(); });
}
