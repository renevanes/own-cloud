/**
 * Het scherm Back-uptests: hoe de vier doelen ervoor staan (backupdoelen.ts), de test die nu loopt, en alle volledige proeven. Alleen voor de eigenaar.
 * De test zelf is de opdracht `drill` (cluster/backuptest.ts). Elke uitslag blijft als gebeurtenis bewaard; daar lezen we hier uit. Tests die buiten je
 * cloud liepen (cluster/buitentest.ts) staan er ook tussen.
 */
import type { FastifyInstance } from "fastify";
import { integer, object } from "../apiContract.js";
import { requireOwner } from "../auth.js";
import { backupDagen } from "../bewaren.js";
import { SOORT, type DoelRij, type Toen } from "../cluster/backupdoelen.js";
import type { Nagekeken } from "../cluster/backupheel.js";
import { testStand, type PlekProef } from "../cluster/backuptest.js";
import { BUITEN } from "../cluster/buitentest.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { heeftInhoud, oordeel, plekLeeg, type Inhoud, type Oordeel } from "../cluster/testuitslag.js";
import type { Dun } from "../cluster/uitdunnen.js";
import { dichtePlekken } from "../cluster/uitdunronde.js";
import { taakStand } from "../druk.js";
import { doelenNu, doelRoutes } from "./backupdoelen.js";
import { plekNaam, type PlekNaam } from "./opslagplek.js";

const PER_KEER = 20;

/**
 * leeg = er stond nog geen back-up; niets = er zat niets in, terwijl je cloud wel gegevens heeft; achter = hij miste de laatste wijzigingen; bestanden = er
 * ontbrak iets of er was iets beschadigd; database of starten = daar ging een test buiten je cloud mis; server, reserve,
 * overname of tijd = zover kwam een oefening (cluster/oefening/regie.ts); anders = zie `melding`.
 */
export type Reden = "leeg" | "niets" | "achter" | "bestanden" | "database" | "starten" | "server" | "reserve" | "overname" | "tijd" | "anders";
const OEFEN: Reden[] = ["database", "bestanden", "starten", "achter", "server", "reserve", "overname", "tijd"];
export interface PlekUitslag {
  naam: string; land: string | null; weg?: boolean; ok: boolean; /** Er kwam niets terug, en er was ook niets. */ leeg: boolean; reden: Reden | null; melding: string | null;
  /** Tijd van de laatste wijziging in deze back-up. */
  tot: number | null;
  duur: number | null; totaal: number | null; goed: number | null; mist: number | null; stuk: number | null; /** Daar gaf de opslag geen antwoord op. */ stil?: number; /** Wat je cloud zelf vond toen hij die bestanden daarna nog eens ophaalde. */ nagekeken?: Nagekeken; archief: number; bytes: number | null; inhoud: Inhoud | null; /** Van een oefening of proef: waarom die bestanden niet goed waren, zonder namen. */ fouten?: string[];
}
/** Van een oefening zonder je servers: waar, hoe lang elk deel duurde en hoe lang er niets kon worden opgeslagen toen de eerste server uitviel (ms), en wat het ongeveer kostte. */
export interface OefenUitslag { plek: string | null; server: number | null; terug: number | null; reserve: number | null; stil: number | null; kosten: number | null }
/** `buiten`: deze test liep niet in je cloud maar op een tijdelijke server; `verslag` is de pagina op GitHub. */
export interface Uitslag { id: number; at: number; uit: Oordeel; buiten: boolean; verslag: string | null; /** Hoe je cloud er toen uitzag; bij oudere tests niet bewaard. */ toen: Toen | null; oefening: OefenUitslag | null; plekken: PlekUitslag[] }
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

const oefenUitslag = ({ plek, kosten, tijden: t = {} }: any): OefenUitslag => ({ plek: typeof plek === "string" ? plek : null, server: getal(t.server), terug: getal(t.terug), reserve: getal(t.reserve), stil: getal(t.stil), kosten: getal(kosten) });
export function leesUitslag(rij: Rij, plek: PlekNaam): Uitslag {
  let lijst: any[] = [];
  try { const l = JSON.parse(rij.data ?? "[]"); if (Array.isArray(l)) lijst = l; } catch { /* dan weten we alleen of hij lukte */ }
  const buiten = rij.kind === BUITEN, { run, repo } = lijst[0] ?? {};
  return {
    id: rij.id, at: rij.ts, uit: oordeel(rij.level, rij.data), buiten, verslag: buiten && run && repo ? `https://github.com/${repo}/actions/runs/${run}` : null, toen: lijst[0]?.toen ?? null, oefening: lijst[0]?.oefening ? oefenUitslag(lijst[0]) : null,
    plekken: lijst.map((r) => {
      const b = r.blobs, detail = String(r.detail ?? "");
      const reden: Reden | null = r.ok ? null : b?.missing || b?.damaged ? "bestanden" : /^geen bruikbare snapshot/.test(detail) ? "leeg" : /^leeg, terwijl/.test(detail) ? "niets"
        : /^hersteld tot seq/.test(detail) || r.stap === "achter" ? "achter" : OEFEN.includes(r.stap) ? r.stap : "anders";
      return {
        ...plek(String(r.store ?? "")), ok: !!r.ok, leeg: plekLeeg(r), reden, melding: reden && ["anders", "server", "reserve", "overname"].includes(reden) ? detail.slice(0, 300) || null : null,
        tot: getal(r.lastTs), duur: getal(r.durationMs), totaal: getal(b?.total), goed: getal(b?.checked), mist: getal(b?.missing), stuk: b?.stil ? b.damaged - b.stil : getal(b?.damaged), ...(b?.stil ? { stil: b.stil } : {}), ...(r.nagekeken ? { nagekeken: r.nagekeken } : {}), ...(b?.mis?.some((m: any) => m.fout) ? { fouten: [...new Set(b.mis.map((m: any) => m.fout).filter(Boolean))].slice(0, 5) as string[] } : {}), archief: getal(b?.archief) ?? 0, bytes: getal(b?.bytes),
        inhoud: inhoudVan(r),
      };
    }),
  };
}

const hoe = (r: PlekProef): Oordeel => (!r.ok ? "mis" : plekLeeg(r) ? "leeg" : "goed");
/** Hoe ver de test is die nu loopt. */
function loopt(svc: ClusterService, plek: PlekNaam): Loopt | null {
  const s = testStand(svc);
  if (!s) return null;
  const t = taakStand("backuptest"), nu = s.nu;
  const wacht: Loopt["wacht"] = t.pauze ? { om: "stil", tot: t.pauze.tot } : t.rem ? { om: "rem", tot: t.rem } : t.vol ? { om: "vol" } : t.inRij ? { om: "beurt" } : null;
  return { sinds: s.sinds, wacht, plekken: s.stores.map((name) => {
    const klaar = s.klaar.find((r) => r.store === name), { naam, land } = plek(name);
    return klaar ? { naam, land, stand: hoe(klaar) } : nu?.store === name ? { naam, land, stand: "nu", begin: nu.begin, keer: nu.keer, gedaan: nu.gedaan, van: nu.van, eerder: nu.eerder } : { naam, land, stand: "straks" };
  }) };
}

/** Hoe lang elke back-up blijft (cluster/uitdunnen.ts), en per opslagplaats wat er staat en wat er bij elke keuze weg zou gaan. Uit de laatste dagelijkse controle. */
export interface Bewaren { dagen: number; plekken: ({ naam: string; land: string | null; dicht: boolean } & Dun)[] }
export function bewaren(svc: ClusterService, plek: PlekNaam): Bewaren {
  const data = svc.db!.prepare("SELECT data FROM cluster_events WHERE kind = ? ORDER BY id DESC LIMIT 1").pluck().get(SOORT.compleet) as string | null | undefined, dicht = dichtePlekken(svc);
  let rijen: DoelRij[] = []; try { rijen = JSON.parse(data ?? "[]"); } catch { /* dan nog niets te laten zien */ }
  return { dagen: backupDagen(), plekken: rijen.flatMap((r) => { if (!r.dun) return []; const { naam, land, weg } = plek(r.store); return weg ? [] : [{ naam, land, dicht: dicht.includes(r.kenmerk), ...r.dun }]; }) };
}

export function backuptestRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  doelRoutes(app);

  /** `voor`: de tests van vóór deze, voor het volgende stuk van de lijst. */
  app.get<{ Querystring: { voor?: number } }>("/api/backuptests", { schema: { querystring: object({ voor: integer(1) }) } }, async (req) => {
    const svc = clusterService(), db = svc?.db;
    if (!svc || !db) return { cluster: false, tests: [] };
    // Op tijd en niet op nummer: een test buiten je cloud kan later binnenkomen dan hij liep.
    const soort = `kind IN ('drill', '${BUITEN}')`, velden = "id, ts, kind, level, data", voor = req.query.voor ?? null;
    const rijen = db.prepare(`SELECT ${velden} FROM cluster_events WHERE ${soort} AND (? IS NULL OR (ts, id) < (SELECT ts, id FROM cluster_events WHERE id = ?)) ORDER BY ts DESC, id DESC LIMIT ?`).all(voor, voor, PER_KEER) as Rij[];
    const aantal = { goed: 0, leeg: 0, mis: 0 };
    for (const r of db.prepare(`SELECT level, data FROM cluster_events WHERE ${soort}`).iterate() as IterableIterator<Rij>) aantal[oordeel(r.level, r.data)]++;
    const plek = plekNaam(svc);
    return {
      cluster: true, doelen: doelenNu(svc), aantal: aantal.goed + aantal.leeg + aantal.mis, mislukt: aantal.mis, leeg: aantal.leeg, bezig: loopt(svc, plek),
      gevuld: heeftInhoud(db), bewaren: bewaren(svc, plek),
      tests: rijen.map((r) => leesUitslag(r, plek)),
    };
  });
}
