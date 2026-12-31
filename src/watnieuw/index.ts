/**
 * Het scherm Wat is er nieuw (web/features/watnieuw.js): elke versie met de dag waarop hij uitkwam en wat er veranderde, de nieuwste eerst. De eigenaar ziet
 * er ook bij welke versie klaarstaat, wat elke server draait, en wanneer zijn cloud een versie kreeg. Dat laatste komt uit de updates die zijn
 * bijgehouden (cluster_jobs, dezelfde als bij Eerdere updates). Wat daar niet in staat weten we niet, en dat zegt het scherm dan ook.
 */
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { isNotLeader } from "../cluster/fence.js";
import { place } from "../cluster/places.js";
import { clusterService } from "../cluster/routes.js";
import { runtime } from "../cluster/runtime.js";
import { updateSummary } from "../cluster/updates.js";
import { TERUGGEZET } from "../cluster/voortgang.js";
import { db, getSetting, setSetting } from "../db.js";
import { plat } from "../plat.js";
import { OWNER_ID } from "../users.js";
import { VERSION, compareVersions } from "../version.js";
import { kaal, ouder, versielog, type Versie } from "./log.js";

const PER_KEER = 60;

interface Update { ok: number; begon: number; klaar: number; versie: string | null; van: string | null; terug: number | null; teruggezet: number | null }
export interface OpCloud {
  /** Sinds dan draait je cloud deze versie. `met`: hij kwam mee met een latere versie. */
  sinds?: number; met?: string;
  /** Hij was er al toen we begonnen met bijhouden. */
  al?: number;
  /** Toen ging je cloud terug naar deze versie. */
  terug?: number;
  /** Bijwerken naar deze versie lukte toen niet. teruggezet: true, false, of null als het niet is bijgehouden. */
  mis?: { op: number; teruggezet: boolean | null };
}

const updates = () => db.prepare(`SELECT status = 'done' AS ok, created AS begon, updated AS klaar, json_extract(params, '$.version') AS versie, json_extract(params, '$.terug') AS terug,
  json_extract(state, '$.vanVersie') AS van, ${TERUGGEZET} AS teruggezet FROM cluster_jobs WHERE type = 'update' AND status IN ('done','failed') ORDER BY created DESC`).all() as Update[];

/** Wanneer deze cloud een versie kreeg, uit de updates (de nieuwste eerst). Leeg: dat weten we niet. */
export function opCloud(versie: string, lijst: Update[]): OpCloud {
  const zelfde = (v: string | null) => compareVersions(v, versie) === 0, vooruit = lijst.filter((u) => !u.terug);
  const kwam = vooruit.find((u) => u.ok && zelfde(u.versie) && !zelfde(u.van)) ?? vooruit.find((u) => u.ok && ouder(u.van, versie) && ouder(versie, u.versie));
  const terug = lijst.find((u) => u.ok && u.terug && zelfde(u.versie)), mis = vooruit.find((u) => !u.ok && zelfde(u.versie));
  const eerste = kwam ? undefined : [...lijst].reverse().find((u) => kaal(u.van)), al = eerste && !ouder(eerste.van, versie) ? eerste.begon : undefined;
  return {
    ...(kwam ? { sinds: kwam.klaar, ...(zelfde(kwam.versie) ? {} : { met: kwam.versie! }) } : {}), ...(al ? { al } : {}), ...(terug ? { terug: terug.klaar } : {}),
    ...(mis ? { mis: { op: mis.klaar, teruggezet: mis.teruggezet === null ? null : !!mis.teruggezet } } : {}),
  };
}

const KWAM = "watnieuw_kwam";
/** Wanneer deze cloud een versie kreeg. Eerst wat de updates bijhielden, anders het moment waarop deze cloud hem voor het eerst draaide. Niet de dag waarop de versie uitkwam. */
function kwamVan(versie: string, gedaan: Update[]): number | null {
  const c = opCloud(versie, gedaan), uitJob = c.terug && c.terug > (c.sinds ?? 0) ? c.terug : c.sinds;
  if (uitJob) return uitJob;
  let bekend: Record<string, number> = {};
  try { bekend = JSON.parse(getSetting(KWAM) || "{}"); } catch { bekend = {}; }
  if (typeof bekend[versie] === "number") return bekend[versie];
  if (versie !== VERSION()) return null;
  const nu = Date.now();
  // Een reserve mag niet schrijven. Bij het bijwerken start die als eerste op de nieuwe versie, terwijl de leider nog de oude draait.
  if (runtime.enabled && !runtime.isLeader()) return null;
  try { setSetting(KWAM, JSON.stringify({ ...bekend, [versie]: nu })); }
  catch (e) { if (!isNotLeader(e)) throw e; return null; }
  return nu;
}
const wijzenVan = (userId: number) => getSetting(`watnieuw:${userId}`) !== "uit";

/** Wat elke server draait, en of er iets klaarstaat of onderweg is. Null zonder servers die zichzelf bijwerken. */
function servers() {
  const svc = clusterService(); if (!svc?.db) return null;
  const u = updateSummary(svc), leider = svc.raft.status().leaderId, naar = u.running?.version ?? u.available;
  const lijst = svc.nodes("status IN ('syncing','ready')").map((n) => ({ id: n.id, naam: place(n), rol: n.kind === "witness" ? "scheidsrechter" : n.id === leider ? "hoofdserver" : "reserve", versie: u.nodes[n.id]?.version ?? null }));
  const van = lijst.map((s) => s.versie).filter((v) => kaal(v)).reduce<string | null>((a, b) => (!a || ouder(b, a) ? b : a), null);
  return { lijst, klaar: naar && (!van || ouder(van, naar)) ? { versie: naar, van, bezig: !!u.running } : null, nieuwste: lijst.reduce<string>((a, s) => (ouder(a, s.versie) ? s.versie! : a), VERSION()) };
}

export async function watNieuwRoutes(app: FastifyInstance) {
  kwamVan(VERSION(), updates());
  app.get<{ Querystring: { voor?: string; zoek?: string } }>("/api/watnieuw", {
    preHandler: requireAuth, schema: { querystring: object({ voor: { type: "string", pattern: "^\\d+(\\.\\d+)*$", maxLength: 30 }, zoek: string(100), aantal: { ...integer(1), maximum: PER_KEER } }) },
  }, async (req) => {
    const { voor, zoek } = req.query, aantal = (req.query as { aantal?: number }).aantal ?? PER_KEER, eigenaar = uid(req) === OWNER_ID, s = eigenaar ? servers() : null;
    const tot = s?.klaar && ouder(s.nieuwste, s.klaar.versie) ? s.klaar.versie : s?.nieuwste ?? VERSION(), alles = versielog(db, tot);
    const woorden = plat(zoek).split(/\s+/).filter(Boolean), past = (v: Versie) => { const t = plat([v.version, ...v.changes].join(" ")); return woorden.every((w) => t.includes(w)); };
    const gevonden = woorden.length ? alles.filter(past) : alles, over = voor ? gevonden.filter((v) => ouder(v.version, voor)) : gevonden, lijst = over.slice(0, aantal), gedaan = updates();
    return {
      cloud: VERSION(), wijzen: wijzenVan(persoon(req)), aantal: gevonden.length, meer: over.length > lijst.length,
      lijst: lijst.map((v) => { const kwam = kwamVan(v.version, gedaan); return { versie: v.version, datum: v.date, regels: v.changes, ...(v.plek ? { plek: v.plek } : {}), ...(kwam ? { kwam } : {}), ...(s ? { cloud: opCloud(v.version, gedaan) } : {}) }; }),
      ...(s ? { servers: s.lijst, klaar: s.klaar && { ...s.klaar, uitleg: alles.some((v) => compareVersions(v.version, s.klaar!.versie) === 0) }, bijgehouden: gedaan.at(-1)?.begon ?? null } : {}),
    };
  });
  app.put<{ Body: { aan: boolean } }>("/api/watnieuw/wijzen", {
    preHandler: requireAuth, schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) },
  }, async (req) => {
    const wie = persoon(req);
    if (req.body.aan) db.prepare("DELETE FROM settings WHERE key = ?").run(`watnieuw:${wie}`);
    else setSetting(`watnieuw:${wie}`, "uit");
    return { ok: true, wijzen: wijzenVan(wie) };
  });
}
