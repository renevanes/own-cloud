/**
 * Het scherm Back-uptests: wanneer je cloud zijn back-up testte, met welke uitslag, en alle tests daarvoor. Alleen voor de eigenaar.
 * De test zelf is de opdracht `drill` (cluster/jobs.ts). Elke uitslag blijft als gebeurtenis bewaard; daar lezen we hier uit.
 */
import type { FastifyInstance } from "fastify";
import { integer, object } from "../apiContract.js";
import { requireOwner } from "../auth.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { opslagPlek } from "./routes.js";

const DAG = 864e5, PER_KEER = 20;

/** Wat er in een back-up zat: zoveel is er terug te halen. */
export interface Inhoud { mails: number; afspraken: number; fotos: number; bestanden: number }
/** leeg = er stond nog geen back-up; achter = hij miste de laatste wijzigingen; bestanden = er ontbrak iets of er was iets beschadigd; anders = zie `melding`. */
export type Reden = "leeg" | "achter" | "bestanden" | "anders";
export interface PlekUitslag {
  naam: string; land: string | null; ok: boolean; reden: Reden | null; melding: string | null;
  /** Tijd van de laatste wijziging in deze back-up. */
  tot: number | null;
  duur: number | null; totaal: number | null; goed: number | null; mist: number | null; stuk: number | null; archief: number; bytes: number | null; inhoud: Inhoud | null;
}
export interface Uitslag { id: number; at: number; ok: boolean; plekken: PlekUitslag[] }

interface Rij { id: number; ts: number; level: string; data: string | null }
const getal = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** In oudere uitslagen staan de aantallen alleen in een zin. */
function inhoudVan(r: any): Inhoud | null {
  if (r.inhoud) return r.inhoud;
  const m = /(\d+) mails, (\d+) afspraken, (\d+) foto's(?:, (\d+) in Bestanden)?/.exec(String(r.detail ?? ""));
  return m && { mails: +m[1], afspraken: +m[2], fotos: +m[3], bestanden: +(m[4] ?? 0) };
}

export function leesUitslag(rij: Rij, plek: (opslag: string) => { naam: string; land: string | null }): Uitslag {
  let lijst: any[] = [];
  try { const l = JSON.parse(rij.data ?? "[]"); if (Array.isArray(l)) lijst = l; } catch { /* dan weten we alleen of hij lukte */ }
  return {
    id: rij.id, at: rij.ts, ok: rij.level === "info",
    plekken: lijst.map((r) => {
      const b = r.blobs, detail = String(r.detail ?? "");
      const reden: Reden | null = r.ok ? null : b?.missing || b?.damaged ? "bestanden" : /^geen bruikbare snapshot/.test(detail) ? "leeg" : /^hersteld tot seq/.test(detail) ? "achter" : "anders";
      return {
        ...plek(String(r.store ?? "")), ok: !!r.ok, reden, melding: reden === "anders" ? detail.slice(0, 300) || null : null,
        tot: getal(r.lastTs), duur: getal(r.durationMs), totaal: getal(b?.total), goed: getal(b?.checked), mist: getal(b?.missing), stuk: getal(b?.damaged), archief: getal(b?.archief) ?? 0, bytes: getal(b?.bytes),
        inhoud: inhoudVan(r),
      };
    }),
  };
}

/** De naam van een opslag zoals mensen hem kennen. Kennen we de aanbieder niet, of is de opslag er niet meer, dan zoals hij in de instellingen heet. */
function plekNaam(svc: ClusterService) {
  const bekend = new Map(svc.cfg.stores.map((s) => { const p = opslagPlek(svc, s); return [s.name, { naam: s.eigen ? p.naam : !p.cloud ? s.name : p.stad ? `${p.stad} · ${p.naam}` : p.naam, land: p.land }]; }));
  return (opslag: string) => bekend.get(opslag) ?? { naam: opslag, land: null };
}

export function backuptestRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  /** `voor`: de tests van vóór deze, voor het volgende stuk van de lijst. */
  app.get<{ Querystring: { voor?: number } }>("/api/backuptests", { schema: { querystring: object({ voor: integer(1) }) } }, async (req) => {
    const svc = clusterService(), db = svc?.db;
    if (!svc || !db) return { cluster: false, tests: [] };
    const rijen = db.prepare("SELECT id, ts, level, data FROM cluster_events WHERE kind = 'drill' AND id < ? ORDER BY id DESC LIMIT ?").all(req.query.voor ?? Number.MAX_SAFE_INTEGER, PER_KEER) as Rij[];
    const telling = db.prepare("SELECT COUNT(*) AS aantal, COALESCE(SUM(level != 'info'), 0) AS mislukt, MAX(CASE WHEN level = 'info' THEN ts END) AS gelukt FROM cluster_events WHERE kind = 'drill'").get() as { aantal: number; mislukt: number; gelukt: number | null };
    const loopt = db.prepare("SELECT created FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running') ORDER BY created LIMIT 1").pluck().get() as number | undefined;
    const elkeDagen = svc.policy().drillEveryDays, plek = plekNaam(svc);
    return {
      cluster: true, elkeDagen, ...telling, bezig: loopt ?? null,
      /** Net als in de vaste ronde (cluster/service.ts): zoveel dagen na de laatste die lukte. Is dat voorbij, dan binnen een uur. */
      volgende: telling.gelukt === null ? null : telling.gelukt + elkeDagen * DAG,
      tests: rijen.map((r) => leesUitslag(r, plek)),
    };
  });
}
