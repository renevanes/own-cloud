/**
 * Boven aan Opslag en kosten (web/features/opslagkosten.js): wat je cloud nu kost, wat dat over een half jaar is als het zo doorgaat, je grens, en de
 * profielen voor je opslag met wat ze schelen. Kiezen verandert alleen wanneer oude bestanden goedkoper staan, nooit je servers.
 */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { getSetting, setSetting } from "../db.js";
import { btwProcent, grensBeeld, kostenBron, overzicht } from "../kosten.js";
import { komtNog } from "../opslag/onderweg.js";
import { leesVanzelf, nuOveral } from "../opslag/vanzelf.js";
import { beheerd } from "../opslag/vanzelfronde.js";
import { vult } from "../opslag/verloop.js";
import { eersteVol, type Meting } from "../opslag/voorspelling.js";
import { schijfmeter } from "../schijfruimte.js";
import { estimate, r2 } from "./costs.js";
import { rekenVan } from "./klassekosten.js";
import { klasse, per100, plekVan } from "./lagen.js";
import { ARCHIEF, JAAR_FEATURE, OPSLAGPROFIELEN, OPSLAGPROFIEL_FEATURE, TREDE, ZUINIG, archiefBijKeuze, metArchief, opslagTrede, tempoVanTrede } from "./opslagprofiel.js";
import { place } from "./places.js";
import { runtime } from "./runtime.js";
import type { ClusterService } from "./service.js";
import { noteerKeuze } from "./soortenroutes.js";
import { FEATURES, nodeInfos } from "./updates.js";

FEATURES.push(OPSLAGPROFIEL_FEATURE, JAAR_FEATURE);
export const MAANDEN = 6;
const DAGEN = 182;
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/**
 * Wat er per maand bij komt als er een half jaar lang elke dag zoveel bij komt. Alles wat erbij komt gaat naar elke opslag, tegen de prijs die daar nu
 * gemiddeld geldt. Null: van een opslag is de prijs of de grootte onbekend. Zonder btw.
 */
export function groeiKost(maten: ClusterService["opslagMaten"], perDag: number, dagen = DAGEN): number | null {
  const som = (erbij: number) => { const e = estimate([], maten.map((m) => ({ ...m, bytes: m.bytes === null ? null : m.bytes + erbij })), (id) => id); return e.complete ? e.total : null; };
  const nu = som(0), dan = som(perDag * dagen); return nu === null || dan === null ? null : r2(Math.max(0, dan - nu));
}

/** Elke server met je gegevens: hoe vol, en hoeveel er per dag bij komt. */
function metingen(svc: ClusterService): Meting[] {
  const info = nodeInfos(svc);
  return svc.nodes("kind = 'data' AND status IN ('syncing','ready')").flatMap((n): Meting[] => {
    const hier = n.id === svc.self.id, ruimte = hier ? schijfmeter.ruimte(svc.dataDir) : info[n.id]?.ruimte, v = hier ? vult() : info[n.id]?.vult;
    return ruimte ? [{ id: n.id, naam: place(n), ...ruimte, perDag: v?.perDag }] : [];
  });
}

export function opslagKostenRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/opslagkosten", archiefKan = (svc: ClusterService) => svc.cfg.stores.length > 1 && svc.cfg.stores.some((s) => s.purpose === "backup" && klasse(s, "archief"));

  app.get(pad, async () => {
    const svc = kern(); if (!svc?.db || !svc.cfg.stores.length || beheerd(svc)) return { enabled: false };
    const stand = (await kostenBron.stand?.(false)) ?? null, o = overzicht(stand), g = grensBeeld(o), keer = 1 + (btwProcent() ?? 0) / 100, nu = r2(o.bedrag - o.aanbieders.reduce((a, p) => a + p.tijdelijk, 0));
    const m = metingen(svc), groei = m.flatMap((x) => (x.perDag === undefined ? [] : [x.perDag])), perDag = groei.length ? Math.max(...groei) : null;
    // Per opslag is de prijs bekend, maar mist er elders een, dan is ook het bedrag van straks te laag. Dan zeggen we niets.
    const erbij = !g.bekend || perDag === null ? null : groeiKost(svc.opslagMaten, perDag), v = eersteVol(m, komtNog()), oud = svc.verdeling?.opslag ?? [];
    const stores = svc.stores.map((s) => s.config), prijs = (naam: string) => (stores.find((s) => s.name === naam)?.eigen ? 0 : svc.gewonePrijs(naam)), nieuw = (archief: boolean) => per100(tempoVanTrede(ZUINIG, archief), stores, prijs, rekenVan(svc)).scheelt;
    const met = nieuw(true), zonder = nieuw(false), verschil = (n: number | null | undefined) => (n == null ? null : r2(n * keer));
    return {
      enabled: true, bedrag: stand ? nu : null, bekend: g.bekend, schijfOnbekend: !!stand?.delen?.schijfOnbekend, slaapt: o.slaapt, btw: !!o.btw, grens: { bedrag: g.bedrag, bevestigd: g.bevestigd }, maanden: MAANDEN, meet: perDag === null, straks: erbij === null ? null : r2(nu + erbij * keer),
      vol: v && v.dagen < 90 ? { id: v.id, naam: m.length > 1 ? v.naam : null, dagen: v.past ? v.dagen : 0 } : null, plekken: new Set(svc.cfg.stores.map((s) => plekVan(s))).size,
      goedkoper: { bytes: Math.max(0, ...oud.map((x) => x.bytes.zuinig + x.bytes.archief)), scheelt: verschil(oud.reduce((a, x) => a + (x.kosten === null || x.zonder === null ? 0 : x.zonder - x.kosten), 0)) },
      trede: opslagTrede(svc) ?? null, telt: !["uit", "vraag"].includes(leesVanzelf(svc)?.stand ?? ""), profielen: OPSLAGPROFIELEN.filter(({ trede }) => trede !== 1 || !runtime.featureMissing(JAAR_FEATURE)).map(({ trede }) => ({ trede, verschil: verschil(svc.verdeling?.profielen?.[trede]) })), gerekend: !!svc.verdeling?.profielen,
      archief: { kan: archiefKan(svc), aan: metArchief(svc), scheelt: met === null || zonder === null ? null : verschil(met - zonder) },
    };
  });

  app.put<{ Body: { trede: number; archief?: boolean } }>(pad, { schema: { body: object({ trede: { type: "integer", enum: OPSLAGPROFIELEN.map((p) => p.trede) }, archief: { type: "boolean" } }, ["trede"]) } }, async (req) => {
    const svc = kern(), { trede, archief } = req.body;
    if (!svc?.db || !svc.cfg.stores.length) throw fout(400, "Deze cloud heeft geen opslag buiten je server. Er valt dan niets te verdelen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (beheerd(svc)) throw fout(409, "Je aanbieder regelt waar je cloud draait.");
    if (runtime.featureMissing(OPSLAGPROFIEL_FEATURE) || (trede === 1 && runtime.featureMissing(JAAR_FEATURE))) throw fout(409, "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.");
    if (archief && !archiefKan(svc)) throw fout(409, "Geen van je back-ups heeft een archief, of je hebt er maar één.");
    const was = opslagTrede(svc), had = metArchief(svc), bij = archief !== undefined ? (archief ? "1" : "0") : archiefBijKeuze({ getSetting }, trede);
    svc.db.transaction(() => {
      if (trede !== was) { const v = getSetting("plaats_voorkeur"); if (v) setSetting("plaats_voorkeur", JSON.stringify({ ...JSON.parse(v), opslag: trede })); else setSetting(TREDE, String(trede)); }
      if (bij !== null) setSetting(ARCHIEF, bij);
      noteerKeuze(uid(req), [...(trede !== was ? [{ wat: "opslagprofiel", naar: String(trede) }] : []), ...(archief !== undefined && archief !== had ? [{ wat: "archiefkopie", naar: archief ? "aan" : "uit" }] : [])]);
    })();
    if (trede !== was || (archief !== undefined && archief !== had)) nuOveral(svc);
    return { ok: true };
  });
}
