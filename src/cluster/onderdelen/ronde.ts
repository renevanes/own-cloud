/**
 * De leider vraagt elk uur aan elke aanbieder wat er in het account staat, en ook als er net aan je servers gewerkt is of als je er in het
 * scherm om vraagt. Wat je cloud zelf weet (rol, versie) gaat om de vijf minuten mee. Alleen lezende verzoeken.
 *
 * Beheert een ander je cloud (de Eigen Cloud Dienst), dan is dat account niet van jou: dan laten we alleen zien wat je cloud zelf weet.
 */
import tls from "node:tls";
import { getAdapter } from "../adapters.js";
import { FEATURES } from "../updates.js";
import type { ClusterService } from "../service.js";
import { S3Store } from "../stores.js";
import { alles, bewaar, weggehaaldDoorJou } from "./bewaard.js";
import { eigenOnderdelen, winkelVan, type Certificaat } from "./eigen.js";
import { kenmerk, leg, type Daar } from "./samen.js";
import { geheimenIn, schoon } from "./schoon.js";
import { bekend, statusVan, verzamel, type Gelezen, type Gemist, type Lees, type RuwOnderdeel, type Soort } from "./soorten.js";

FEATURES.push("onderdelen-v1");
const MIN = 60_000, UUR = 60 * MIN, VAAK = 5 * MIN;

/** Per aanbieder: wanneer gelezen, wat toen lukte, en waarom iets niet lukte. */
export interface Keer { at: number; gevraagd: Soort[]; gemist: Gemist[]; dicht?: "mag-niet" | "lukte-niet" }
interface Stand { bij: Record<string, Keer>; cert?: Certificaat | null }
export function stand(svc: ClusterService): Stand {
  try { const s = JSON.parse(svc.getSetting("onderdelen_gelezen") || "{}") as Partial<Stand>; return { bij: s.bij ?? {}, cert: s.cert ?? null }; } catch { return { bij: {} }; }
}

type Bron = { aanbieder: string; lees: (lees: Lees) => Promise<void> | void };
/** Welke accounts je cloud mag bekijken: die van je servers, je DNS en je opslag. */
export function bronnen(svc: ClusterService): Bron[] {
  const uit: Bron[] = [];
  for (const [id, velden] of Object.entries(svc.cfg.providers)) {
    const s = getAdapter(id)?.servers; if (!s || velden.api) continue;
    uit.push({ aanbieder: id, lees: s.onderdelen ? (lees) => s.onderdelen!(velden, lees)
      // Een aanbieder zonder eigen lezer: dan in elk geval de servers die de naam van deze cloud dragen.
      : (lees) => void lees("server", async () => (await s.create(velden).list(svc.cfg.cluster)).map((x): RuwOnderdeel => ({ soort: "server", nummer: x.serverId.split("/").slice(0, 2).join("/"), naam: x.nodeId || x.serverId, labels: { cluster: svc.cfg.cluster, node: x.nodeId } }))) });
  }
  for (const d of svc.cfg.dns) {
    const a = getAdapter(d.type)?.dns; if (!a?.onderdelen || d.api) continue;
    uit.push({ aanbieder: d.type, lees: (lees) => a.onderdelen!({ ...d.fields, ...(d.token ? { token: d.token } : {}) }, lees, d.zone ?? svc.cfg.domain ?? "") });
  }
  const gehad = new Set<string>();
  for (const s of svc.cfg.stores) {
    if (s.type !== "s3" || s.eigen || !s.accessKey || gehad.has(`${s.endpoint} ${s.accessKey}`)) continue;
    gehad.add(`${s.endpoint} ${s.accessKey}`);
    const adres = (() => { try { return new URL(s.endpoint ?? "").host; } catch { return ""; } })();
    // Een sleutel die maar bij één bucket mag, kan de lijst niet opvragen. De eigen bucket staat er dan toch: die kent je cloud zelf.
    uit.push({ aanbieder: winkelVan(s), lees: (lees) => void lees("opslag", async () => (await new S3Store(s).listBuckets()).map((naam): RuwOnderdeel => ({ soort: "opslag", nummer: naam, naam, regio: s.region ?? null, type: "Bucket", stand: "goed", feiten: bekend({ adres: [adres] }) }))) });
  }
  return uit;
}

async function certificaat(domein: string | undefined): Promise<Certificaat | null> {
  if (!domein) return null;
  const naam = `cloud.${domein}`;
  return new Promise((klaar) => {
    const s = tls.connect({ host: naam, port: 443, servername: naam, timeout: 5000 }, () => {
      const c = s.getPeerCertificate(), datum = (t: string) => new Date(t).getTime(), eerste = (x: unknown) => String((Array.isArray(x) ? x[0] : x) ?? "");
      s.end();
      klaar(c?.valid_to ? { namen: [...new Set([naam, ...String(c.subjectaltname ?? "").split(", ").map((x) => x.replace(/^DNS:/, ""))])].filter(Boolean), uitgever: eerste(c.issuer?.O) || eerste(c.issuer?.CN), van: datum(c.valid_from), tot: datum(c.valid_to), nummer: c.fingerprint256 ?? "" } : null);
    });
    s.on("error", () => klaar(null)); s.on("timeout", () => { s.destroy(); klaar(null); });
  });
}
/** Te vervangen in tests. */
export const net = { certificaat };

/** Welke taken er sinds `sinds` liepen, om te kunnen zeggen waardoor iets veranderde. */
const werkSinds = (svc: ClusterService, sinds: number) => svc.db!.prepare("SELECT DISTINCT type FROM cluster_jobs WHERE updated >= ? OR status IN ('pending','running')").pluck().all(sinds) as string[];
const LOOPT = new Set(["spawn", "move", "remove", "sleep", "drill"]);

interface Werk { bezig: Promise<void> | null; eigen: number; vraag: boolean; probeer: number }
const werk = new WeakMap<ClusterService, Werk>();
const van = (svc: ClusterService) => { let w = werk.get(svc); if (!w) werk.set(svc, w = { bezig: null, eigen: 0, vraag: false, probeer: 0 }); return w; };
/** Loopt er nu iets, of komt het zo? */
export const bezig = (svc: ClusterService) => { const w = van(svc); return !!w.bezig || w.vraag; };
/** Zo snel mogelijk alles opnieuw vragen. Hooguit eens per minuut: aanbieders tellen hoe vaak je iets vraagt. */
export function vraagOpnieuw(svc: ClusterService, nu = Date.now()) {
  const w = van(svc), laatst = Math.max(0, ...Object.values(stand(svc).bij).map((b) => b.at));
  if (w.bezig || nu - laatst < MIN) return;
  w.vraag = true; void onderdelenRonde(svc, nu).catch((e) => console.error("onderdelen:", (e as Error).message));
}

export function onderdelenRonde(svc: ClusterService, nu = Date.now()): Promise<void> {
  const w = van(svc);
  if (w.bezig) return w.bezig;
  if (!svc.db || !svc.raft.isLeader() || svc.cfg.oefening) return Promise.resolve();
  const s = stand(svc), ids = new Set(bronnen(svc).map((b) => b.aanbieder)), oudst = Math.min(...[...ids].map((id) => s.bij[id]?.at ?? 0));
  const klaar = svc.db.prepare("SELECT MAX(updated) FROM cluster_jobs WHERE status IN ('done','failed') AND type IN ('spawn','move','remove','sleep','drill','herstart')").pluck().get() as number | null;
  const ophalen = w.vraag || (ids.size > 0 && (nu - oudst >= UUR || (klaar !== null && klaar > oudst && nu - klaar >= MIN)) && nu - w.probeer >= VAAK);
  if (!ophalen && nu - w.eigen < VAAK) return Promise.resolve();
  if (ophalen) w.probeer = nu;
  w.eigen = nu;
  return w.bezig = (ophalen ? lezen(svc, nu) : Promise.resolve().then(() => werkBij(svc, nu))).finally(() => { w.bezig = null; w.vraag = false; });
}

/** Nu meteen één aanbieder lezen en wachten tot het er staat: vlak voor je cloud daar iets weghaalt. */
export async function leesNu(svc: ClusterService, aanbieder: string, nu = Date.now()) {
  const w = van(svc);
  while (w.bezig) await w.bezig.catch(() => {});
  await (w.bezig = lezen(svc, nu, aanbieder).finally(() => { w.bezig = null; }));
}

async function lezen(svc: ClusterService, nu: number, alleen?: string) {
  const per = new Map<string, Bron[]>();
  for (const b of bronnen(svc)) if (!alleen || b.aanbieder === alleen) per.set(b.aanbieder, [...(per.get(b.aanbieder) ?? []), b]);
  const uit = new Map<string, Gelezen>(), dicht = new Map<string, "mag-niet" | "lukte-niet">(), rij = [...per];
  // Drie accounts tegelijk is genoeg: per account lopen er al een paar verzoeken naast elkaar.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let x; (x = rij.shift());) {
      const [id, l] = x, samen: Gelezen = { onderdelen: [], gevraagd: [], gemist: [] };
      for (const b of l) try {
        const g = await verzamel((lees) => b.lees(lees));
        samen.onderdelen.push(...g.onderdelen); samen.gemist.push(...g.gemist); samen.gevraagd = [...new Set([...samen.gevraagd, ...g.gevraagd])];
      } catch (e) { dicht.set(id, [401, 403].includes(statusVan(e)) ? "mag-niet" : "lukte-niet"); }
      uit.set(id, samen);
    }
  }));
  const cert = await net.certificaat(svc.cfg.domain).catch(() => null);
  if (!svc.raft.isLeader()) return;
  werkBij(svc, nu, uit, dicht, cert);
}

/** Alles opnieuw bij elkaar leggen. Zonder `vers` met wat de aanbieders de vorige keer zeiden. */
export function werkBij(svc: ClusterService, nu: number, vers = new Map<string, Gelezen>(), dicht = new Map<string, "mag-niet" | "lukte-niet">(), cert?: Certificaat | null) {
  const s = stand(svc), was = alles(svc), ids = new Set(bronnen(svc).map((b) => b.aanbieder)), geheim = geheimenIn(svc.cfg.providers, svc.cfg.stores, svc.cfg.dns);
  for (const g of [svc.cfg.masterKey, svc.cfg.clusterKey, svc.cfg.joinToken]) if (g) geheim.add(g);
  const vorige = Math.max(0, ...Object.values(s.bij).map((b) => b.at)), kende = new Set(Object.keys(s.bij));
  for (const [id, g] of vers) s.bij[id] = { at: nu, gevraagd: g.gevraagd, gemist: g.gemist, ...(dicht.has(id) ? { dicht: dicht.get(id) } : {}) };
  for (const id of Object.keys(s.bij)) if (!ids.has(id)) delete s.bij[id];
  if (cert !== undefined && (cert || !svc.cfg.domain)) s.cert = cert;

  const heel = (aanbieder: string, soort: Soort) => { const b = s.bij[aanbieder]; return !!b && !b.dicht && b.gevraagd.includes(soort) && !b.gemist.some((m) => m.soort === soort); };
  const rauw = new Map<string, string>(), weggehaald = weggehaaldDoorJou(svc), daar: { aanbieder: string; item: Daar }[] = [], gehad = new Set<string>();
  for (const [aanbieder, g] of vers) for (const o of g.onderdelen) {
    const { ruw, ...item } = schoon(o, geheim) as RuwOnderdeel, id = kenmerk(aanbieder, item.soort, item.nummer);
    // Net zelf weggehaald: een aanbieder noemt het soms nog even.
    if (gehad.has(id) || nu - (weggehaald[id] ?? 0) < UUR) continue;
    gehad.add(id); daar.push({ aanbieder, item }); if (ruw) rauw.set(id, JSON.stringify(ruw));
  }
  // Wat deze keer niet is gelezen, of waar de sleutel nu even niet bij kon, blijft zoals het was. Is de sleutel weggehaald, dan vervalt het.
  for (const r of was) if (r.daar && !gehad.has(r.id) && ids.has(r.aanbieder) && !(vers.has(r.aanbieder) && heel(r.aanbieder, r.soort))) daar.push({ aanbieder: r.aanbieder, item: r.daar });

  const taken = werkSinds(svc, Math.min(vorige || nu, nu - VAAK));
  const nieuw = leg({ cluster: svc.cfg.cluster, daar, eigen: eigenOnderdelen(svc, s.cert ?? null), gezien: heel, bezig: taken.some((t) => LOOPT.has(t)), sleutels: Object.values(svc.cfg.providers).map((p) => p.sshKey ?? "").filter(Boolean) });
  // Alles wat hier niet meer in staat is er echt niet meer: wat we niet konden nakijken, staat er nog bij.
  bewaar(svc, nieuw, { rauw, werk: taken, bekend: (a) => a === "cloud" || a === "manual" ? was.length > 0 : kende.has(a), nu });
  if (vers.size) svc.setSettingRaw("onderdelen_gelezen", JSON.stringify(s));
}
