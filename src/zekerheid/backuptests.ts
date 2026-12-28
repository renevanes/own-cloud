/**
 * Het scherm Back-uptests: wanneer je cloud zijn back-up testte, met welke uitslag, en alle tests daarvoor. Alleen voor de eigenaar.
 * De test zelf is de opdracht `drill` (cluster/backuptest.ts). Elke uitslag blijft als gebeurtenis bewaard; daar lezen we hier uit. Tests die buiten je
 * cloud liepen (cluster/buitentest.ts) staan er ook tussen.
 */
import type { FastifyInstance } from "fastify";
import { integer, object } from "../apiContract.js";
import { requireOwner } from "../auth.js";
import { opslagIds } from "../cluster/adapters.js";
import { testStand, type PlekProef } from "../cluster/backuptest.js";
import { BUITEN } from "../cluster/buitentest.js";
import { storeOfferId } from "../cluster/costs.js";
import { volgendeTest } from "../cluster/proefritme.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import { heeftInhoud, oordeel, plekLeeg, type Inhoud, type Oordeel } from "../cluster/testuitslag.js";
import { taakStand } from "../druk.js";
import { opslagPlek } from "./routes.js";

const PER_KEER = 20;

/**
 * leeg = er stond nog geen back-up; niets = er zat niets in, terwijl je cloud wel gegevens heeft; achter = hij miste de laatste wijzigingen; bestanden = er
 * ontbrak iets of er was iets beschadigd; database of starten = daar ging een test buiten je cloud mis; anders = zie `melding`.
 */
export type Reden = "leeg" | "niets" | "achter" | "bestanden" | "database" | "starten" | "anders";
export interface PlekUitslag {
  naam: string; land: string | null; weg?: boolean; ok: boolean; /** Er kwam niets terug, en er was ook niets. */ leeg: boolean; reden: Reden | null; melding: string | null;
  /** Tijd van de laatste wijziging in deze back-up. */
  tot: number | null;
  duur: number | null; totaal: number | null; goed: number | null; mist: number | null; stuk: number | null; archief: number; bytes: number | null; inhoud: Inhoud | null;
}
/** `buiten`: deze test liep niet in je cloud maar op een tijdelijke server; `verslag` is de pagina op GitHub. */
export interface Uitslag { id: number; at: number; uit: Oordeel; buiten: boolean; verslag: string | null; plekken: PlekUitslag[] }
/** De test die nu loopt, per opslag. Zonder `van` haalt hij daar de database nog terug. */
export interface Loopt {
  sinds: number; plekken: { naam: string; land: string | null; stand: "goed" | "leeg" | "mis" | "nu" | "straks"; begin?: number; keer?: number; gedaan?: number; van?: number; eerder?: number }[];
  /** Waarom hij nu even niets doet, en tot wanneer (0 = tot de eigenaar hem weer aanzet). */
  wacht: { om: "stil" | "rem" | "vol" | "beurt"; tot?: number } | null;
}

interface Rij { id: number; ts: number; kind: string; level: string; data: string | null }
const getal = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** In oudere uitslagen staan de aantallen alleen in een zin. */
function inhoudVan(r: any): Inhoud | null {
  if (r.inhoud) return r.inhoud;
  const m = /(\d+) mails, (\d+) afspraken, (\d+) foto's(?:, (\d+) in Bestanden)?/.exec(String(r.detail ?? ""));
  return m && { mails: +m[1], afspraken: +m[2], fotos: +m[3], bestanden: +(m[4] ?? 0) };
}

type Plek = (opslag: string) => { naam: string; land: string | null; /** Je cloud gebruikt deze opslag niet meer. */ weg?: boolean };
export function leesUitslag(rij: Rij, plek: Plek): Uitslag {
  let lijst: any[] = [];
  try { const l = JSON.parse(rij.data ?? "[]"); if (Array.isArray(l)) lijst = l; } catch { /* dan weten we alleen of hij lukte */ }
  const buiten = rij.kind === BUITEN, { run, repo } = lijst[0] ?? {};
  return {
    id: rij.id, at: rij.ts, uit: oordeel(rij.level, rij.data), buiten, verslag: buiten && run && repo ? `https://github.com/${repo}/actions/runs/${run}` : null,
    plekken: lijst.map((r) => {
      const b = r.blobs, detail = String(r.detail ?? "");
      const reden: Reden | null = r.ok ? null : b?.missing || b?.damaged ? "bestanden" : /^geen bruikbare snapshot/.test(detail) ? "leeg" : /^leeg, terwijl/.test(detail) ? "niets"
        : /^hersteld tot seq/.test(detail) || r.stap === "achter" ? "achter" : r.stap === "database" || r.stap === "starten" ? r.stap : "anders";
      return {
        ...plek(String(r.store ?? "")), ok: !!r.ok, leeg: plekLeeg(r), reden, melding: reden === "anders" ? detail.slice(0, 300) || null : null,
        tot: getal(r.lastTs), duur: getal(r.durationMs), totaal: getal(b?.total), goed: getal(b?.checked), mist: getal(b?.missing), stuk: getal(b?.damaged), archief: getal(b?.archief) ?? 0, bytes: getal(b?.bytes),
        inhoud: inhoudVan(r),
      };
    }),
  };
}

/** De naam van een opslag zoals mensen hem kennen. Kennen we de aanbieder niet, dan zoals hij in de instellingen heet. */
function plekNaam(svc: ClusterService): Plek {
  const noem = (s: StoreConfig) => { const p = opslagPlek(svc, s); return { naam: s.eigen ? p.naam : !p.cloud ? s.name : p.stad ? `${p.stad} · ${p.naam}` : p.naam, land: p.land }; };
  const bekend = new Map(svc.cfg.stores.map((s) => [s.name, noem(s)]));
  // Is de opslag er niet meer, dan zegt de naam meestal nog bij wie en waar hij stond: upcloud-europe-2, scaleway-nl-ams-backup.
  return (opslag) => bekend.get(opslag) ?? { ...noem({ name: opslag, type: "s3", purpose: "backup", region: opslag.replace(`${storeOfferId(opslag, opslagIds())}-`, "").replace(/-backup$/, "") }), weg: true };
}

const hoe = (r: PlekProef): Oordeel => (!r.ok ? "mis" : plekLeeg(r) ? "leeg" : "goed");
/** Hoe ver de test is die nu loopt. */
function loopt(svc: ClusterService, plek: Plek): Loopt | null {
  const s = testStand(svc);
  if (!s) return null;
  const t = taakStand("backuptest"), nu = s.nu;
  const wacht: Loopt["wacht"] = t.pauze ? { om: "stil", tot: t.pauze.tot } : t.rem ? { om: "rem", tot: t.rem } : t.vol ? { om: "vol" } : t.inRij ? { om: "beurt" } : null;
  return { sinds: s.sinds, wacht, plekken: svc.cfg.stores.map(({ name }) => {
    const klaar = s.klaar.find((r) => r.store === name), { naam, land } = plek(name);
    return klaar ? { naam, land, stand: hoe(klaar) } : nu?.store === name ? { naam, land, stand: "nu", begin: nu.begin, keer: nu.keer, gedaan: nu.gedaan, van: nu.van, eerder: nu.eerder } : { naam, land, stand: "straks" };
  }) };
}

export function backuptestRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  /** `voor`: de tests van vóór deze, voor het volgende stuk van de lijst. */
  app.get<{ Querystring: { voor?: number } }>("/api/backuptests", { schema: { querystring: object({ voor: integer(1) }) } }, async (req) => {
    const svc = clusterService(), db = svc?.db;
    if (!svc || !db) return { cluster: false, tests: [] };
    // Op tijd en niet op nummer: een test buiten je cloud kan later binnenkomen dan hij liep.
    const soort = `kind IN ('drill', '${BUITEN}')`, velden = "id, ts, kind, level, data", voor = req.query.voor ?? null;
    const rijen = db.prepare(`SELECT ${velden} FROM cluster_events WHERE ${soort} AND (? IS NULL OR (ts, id) < (SELECT ts, id FROM cluster_events WHERE id = ?)) ORDER BY ts DESC, id DESC LIMIT ?`).all(voor, voor, PER_KEER) as Rij[];
    const aantal = { goed: 0, leeg: 0, mis: 0 };
    for (const r of db.prepare(`SELECT level, data FROM cluster_events WHERE ${soort}`).iterate() as IterableIterator<Rij>) aantal[oordeel(r.level, r.data)]++;
    const eigen = db.prepare(`SELECT ${velden} FROM cluster_events WHERE kind = 'drill' ORDER BY id DESC LIMIT 1`).get() as Rij | undefined;
    const elkeDagen = svc.policy().drillEveryDays, plek = plekNaam(svc);
    return {
      cluster: true, elkeDagen, aantal: aantal.goed + aantal.leeg + aantal.mis, mislukt: aantal.mis, leeg: aantal.leeg, bezig: loopt(svc, plek),
      /** De laatste test van je cloud zelf: die kijkt elke opslag na en bepaalt wanneer de volgende komt. */
      laatste: eigen ? leesUitslag(eigen, plek) : null,
      /** Is dat al voorbij, dan begint hij bij de volgende ronde (cluster/service.ts), binnen tien minuten. */
      volgende: volgendeTest(db, elkeDagen), gevuld: heeftInhoud(db),
      tests: rijen.map((r) => leesUitslag(r, plek)),
    };
  });
}
