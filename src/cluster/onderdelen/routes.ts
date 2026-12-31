/**
 * Wat het scherm Alle onderdelen vraagt (web/features/onderdelen.js). Alleen de eigenaar komt hier (cluster/routes.ts). Alles komt uit de
 * tabellen: het scherm wacht nooit op een aanbieder. Woorden maakt het scherm zelf; hier staan alleen codes, zodat elke taal klopt.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../../apiContract.js";
import { getAdapter } from "../adapters.js";
import { beheerd, fout } from "../clouds.js";
import { r2 } from "../costs.js";
import type { ClusterService } from "../service.js";
import { alles, logVan, ruw, type Bewaard } from "./bewaard.js";
import { aanpasRoutes, kan } from "./aanpassen.js";
import { kost, kostErbij } from "./prijs.js";
import { apparaatNu, LEVEND } from "./eigen.js";
import { eigenApparaten } from "../../zekerheid/apparaten.js";
import { naamVan } from "./namen.js";
import { bezig, stand, vraagOpnieuw, werkBij } from "./ronde.js";
import { plat } from "./schoon.js";
import { teksten } from "./soorten.js";

const LOG = 12;
const bedrijf = (id: string) => getAdapter(id)?.name ?? id;
const plekVan = (r: Bewaard) => {
  const a = getAdapter(r.aanbieder), id = r.regio ?? ""; if (!id) return "";
  const l = [...(a?.servers?.regions ?? []), ...(a?.storage?.regions ?? [])], x = l.find((p) => p.id === id) ?? l.find((p) => p.id.split("@")[0] === id.split("@")[0]);
  return x?.label ?? id;
};
const kosten = (svc: ClusterService, r: Bewaard) => { const maand = kost(svc, r); return { maand: maand === null ? null : r2(maand), bij: r2(kostErbij(svc, r)) }; };
const kort = (svc: ClusterService, r: Bewaard) => ({
  id: r.id, soort: r.soort, naam: naamVan(svc, r), aanbieder: r.aanbieder, van: bedrijf(r.aanbieder), plek: plekVan(r), stand: r.stand, type: r.type, gb: r.gb, maand: kosten(svc, r).maand, hoort: r.hoort, los: r.los, anders: r.anders.length,
  ip: teksten(r.daar?.feiten?.ipv4, r.hier?.feiten.ipv4)[0] ?? null, rol: r.hier?.feiten.rol ?? null, draait: r.soort === "apparaat" ? r.hier?.feiten.taken ?? [] : undefined, wie: r.hier?.wie ?? null, weg: r.weg,
});

/** Taken die over deze server gingen, ook van voor dit scherm er was. */
function taken(svc: ClusterService, node: string) {
  const zoek = `%"${node}"%`;
  return (svc.db!.prepare("SELECT id, type, status, created, updated FROM cluster_jobs WHERE type IN ('spawn','move','remove','sleep','herstart') AND (params LIKE ? OR state LIKE ?) ORDER BY created DESC LIMIT 20").all(zoek, zoek) as { id: string; type: string; status: string; created: number; updated: number }[])
    .map((t) => ({ type: t.type, status: t.status, van: t.created, tot: t.updated }));
}

export function onderdelenRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/onderdelen";
  aanpasRoutes(app, kern);
  const nodig = () => { const svc = kern(); if (!svc?.db) throw fout(400, "Deze cloud draait op één eigen server. Er is niets bij een aanbieder om te laten zien."); return svc; };

  app.get(pad, async () => {
    const svc = kern(); if (!svc?.db) return { enabled: false };
    // Nog nooit gekeken: dan nu. Tot de aanbieders antwoorden staat er al wat je cloud zelf weet; het scherm vraagt vanzelf opnieuw.
    if (svc.raft.isLeader() && !alles(svc).length) { werkBij(svc, Date.now()); vraagOpnieuw(svc); }
    const ooit = alles(svc, true), s = stand(svc), namen = new Map(ooit.map((r) => [r.id, r]));
    const laatst = svc.db.prepare("SELECT id, onderdeel, at, wat, oud, nieuw, door FROM onderdeel_log ORDER BY id DESC LIMIT 8").all() as { onderdeel: string }[];
    return {
      enabled: true, beheerd: beheerd(svc), bezig: bezig(svc),
      bij: Object.entries(s.bij).map(([id, b]) => ({ id, naam: bedrijf(id), at: b.at, dicht: b.dicht ?? null, gemist: [...new Map(b.gemist.map((m) => [m.soort, { soort: m.soort, waarom: m.waarom }])).values()] })),
      lijst: ooit.filter((r) => !r.weg).map((r) => kort(svc, r)),
      laatst: laatst.map((w) => ({ ...w, soort: namen.get(w.onderdeel)?.soort ?? null, naam: namen.has(w.onderdeel) ? naamVan(svc, namen.get(w.onderdeel)!) : "" })),
    };
  });

  /** Nu alles opnieuw vragen aan de aanbieders; het scherm haalt daarna de lijst op zolang `bezig` waar is. */
  app.post(`${pad}/nu`, async () => {
    const svc = nodig();
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    vraagOpnieuw(svc);
    return { bezig: bezig(svc) };
  });

  /** Eén onderdeel. `id` mag ook het nummer van een server in je cloud zijn, of de naam van een opslag: zo kan elk scherm ernaar wijzen. */
  app.get<{ Params: { id: string }; Querystring: { voor?: number } }>(`${pad}/:id`, { schema: { params: object({ id: string(200) }, ["id"]), querystring: object({ voor: { type: "integer", minimum: 1 } }, []) } }, async (req) => {
    const svc = nodig(), l = alles(svc, true), zoek = req.params.id;
    let r = l.find((x) => x.id === zoek) ?? l.find((x) => !x.weg && x.hier?.wie === zoek) ?? l.find((x) => x.hier?.wie === zoek);
    // Een server die net is gemaakt of een telefoon die net meedoet, staat er na de volgende ronde in.
    const apparaat = eigenApparaten(svc).find((a) => a.id === (r?.hier?.wie ?? zoek));
    if (!r && svc.raft.isLeader() && (apparaat || svc.nodes(LEVEND).some((n) => n.id === zoek))) { werkBij(svc, Date.now()); r = alles(svc).find((x) => x.hier?.wie === zoek); }
    if (!r) throw fout(404, "Dit onderdeel staat niet meer in je cloud of in je account.");
    const log = logVan(svc, r.id, req.query.voor ?? Number.MAX_SAFE_INTEGER, LOG + 1), per = new Map(l.map((x) => [x.id, x]));
    const bron = stand(svc).bij[r.aanbieder] ?? null;
    return {
      ...kort(svc, r), nummer: r.nummer, regio: r.regio, kosten: kosten(svc, r), eerst: r.eerst, gemaakt: r.daar?.gemaakt ?? null,
      daar: r.daar && { cpus: r.daar.cpus ?? null, ram: r.daar.ramGb ?? null, feiten: r.daar.feiten ?? {}, labels: r.daar.labels ?? {} }, hier: r.hier && { feiten: { ...r.hier.feiten, ...(apparaat && r.soort === "apparaat" ? apparaatNu(apparaat) : {}) }, type: r.hier.type }, verschil: r.anders,
      gelezen: bron && { at: bron.at, dicht: bron.dicht ?? null, mis: bron.gemist.find((m) => m.soort === r!.soort)?.waarom ?? null },
      aan: r.aan.map((id) => per.get(id)).filter((x): x is Bewaard => !!x && !x.weg).map((x) => kort(svc, x)),
      log: log.slice(0, LOG), meer: log.length > LOG, taken: r.hier && r.soort === "server" ? taken(svc, r.hier.wie) : [],
      ruw: plat(ruw(svc, r.id)), kan: kan(svc, r), ding: r.soort === "apparaat" ? apparaat?.soort ?? null : null,
    };
  });
}
