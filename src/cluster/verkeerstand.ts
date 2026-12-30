/**
 * Netwerkverkeer per maand, en wat het kost. Elke server telt zelf (verkeermeter.ts); de leider vraagt dat elk uur op en telt het bij de maand
 * (tabel netverkeer). Zo blijft het kloppen als een server opnieuw start of een andere server gaat leiden.
 *
 * Aanbieders rekenen alleen wat naar buiten gaat. Bij een server is dat alles wat hij verstuurt: naar mensen, naar je andere servers en naar je
 * opslag. Bij opslag is het wat eruit gelezen wordt door een server op een andere plek.
 *
 * Wat we niet zien: een nieuwe server die bij zijn start de database uit de opslag haalt, en wat iemand buiten je cloud om doet.
 */
import { maandVan } from "../kosten.js";
import { adapters, getAdapter } from "./adapters.js";
import { storeOfferId, verkeerKost, type Erbij } from "./costs.js";
import { aanbieder } from "./lagen.js";
import { place } from "./places.js";
import { verkeerPrijs } from "./prijzen.js";
import type { ClusterService, NodeRow } from "./service.js";
import type { StoreConfig } from "./stores.js";
import { vastVerkeer, type Verkeer } from "./tarieven.js";
import { rpc } from "./transport.js";
import { FEATURES, featureMissing } from "./updates.js";
import { adresVan, herkomst, meterstand, volg, type Meterstand, type Tel } from "./verkeermeter.js";

/** Een server met een oudere versie kent de tabel nog niet. Tot die is bijgewerkt schrijven we niets; de tellers lopen intussen door. */
const KENT = "netverkeer-v1";
FEATURES.push(KENT);

const DAG = 86400_000, LAATST = "verkeer_laatst";
/** Korter meten zegt te weinig over een hele maand: één volledige back-uptest zou dan meteen meetellen alsof hij elke dag draait. */
const GENOEG = 7 * DAG;

type Som = { uit: number; binnen: number; gratis: number; naar_opslag: number; naar_servers: number };
interface Rij extends Som { maand: string; soort: "server" | "opslag"; id: string; aanbieder: string; regio: string; sinds: number; bij: number }
type Vorige = Record<string, { at: number; stand: Meterstand }>;

/** De opslag waar verkeer bij telt: per adres één, want twee buckets op dezelfde plek zijn voor de aanbieder één rekening. */
function opslagplekken(svc: ClusterService) {
  const ids = adapters().filter((a) => a.storage).map((a) => a.id), uit = new Map<string, { adres: string; id: string; aanbieder: string; regio: string }>();
  for (const s of svc.cfg.stores) {
    const adres = s.eigen ? null : adresVan(s), van = aanbieder(s) ?? storeOfferId(s.name, ids);
    if (adres && van) uit.set(adres, { adres, id: new URL(adres).host, aanbieder: van, regio: s.region ?? "" });
  }
  return uit;
}
/** Kost lezen vanaf deze server niets, omdat de opslag op dezelfde plek staat? Een plek voor servers heet daar "nl-ams-1", en de opslag "nl-ams". */
const zelfdePlek = (n: { provider: string; region: string | null }, o: { aanbieder: string; regio: string }) =>
  n.provider === o.aanbieder && !!o.regio && !!n.region?.startsWith(o.regio) && !!vastVerkeer("opslag", o.aanbieder)?.zelfdePlek;

/** Op elke server, elke minuut: tel wat er naar je opslag en je andere servers gaat. Er kan een server of opslag bij zijn gekomen. */
export const volgAlles = (svc: ClusterService) =>
  volg([...svc.cfg.stores.map((s) => (s.eigen ? null : adresVan(s))), ...svc.raft.servers.filter((m) => m.id !== svc.self.id).flatMap((m) => [herkomst(m.clusterUrl), herkomst(m.apiUrl)])]);

const min = (a: Tel, b: Tel | undefined): Tel => (b ? [a[0] - b[0], a[1] - b[1]] : a);
/**
 * Wat er sinds de vorige keer bij kwam. Startte de machine of het programma intussen opnieuw, dan begon de teller weer bij nul en telt alles
 * wat er nu staat. Zagen we deze server nog nooit, dan telt alleen wat zeker van deze maand is.
 */
export function bijgekomen(was: { at: number; stand: Meterstand } | undefined, nu: Meterstand, at: number, begin: number) {
  const sinds = was ? Math.max(begin, was.at) : null;
  const zelfde = was && was.stand.aan === nu.aan && !!was.stand.kaart && !!nu.kaart && nu.kaart[0] >= was.stand.kaart[0] && nu.kaart[1] >= was.stand.kaart[1];
  const kaart: Tel = !nu.kaart ? [0, 0] : zelfde ? min(nu.kaart, was.stand.kaart!) : was || nu.aanSinds >= begin ? nu.kaart : [0, 0];
  const loopt = was?.stand.proces === nu.proces, telt = !!was || nu.procesSinds >= begin;
  const per = Object.fromEntries(Object.entries(nu.per).map(([a, t]): [string, Tel] => [a, !telt ? [0, 0] : min(t, loopt ? was!.stand.per[a] : undefined)]));
  return { kaart, per, sinds: sinds ?? (nu.aanSinds >= begin ? nu.aanSinds : at), perSinds: sinds ?? (nu.procesSinds >= begin ? nu.procesSinds : at) };
}

const begin = (maand: string) => Date.parse(`${maand}-01T00:00:00Z`);
const maandErna = (maand: string) => { const [j, m] = maand.split("-").map(Number); return Date.UTC(j, m, 1); };
const vorigeMaand = (maand: string) => new Date(begin(maand) - 1).toISOString().slice(0, 7);

function telBij(svc: ClusterService, r: Pick<Rij, "maand" | "soort" | "id" | "aanbieder" | "regio" | "sinds" | "bij"> & Partial<Som>) {
  svc.db!.prepare(`INSERT INTO netverkeer (maand, soort, id, aanbieder, regio, uit, binnen, gratis, naar_opslag, naar_servers, sinds, bij)
    VALUES (@maand, @soort, @id, @aanbieder, @regio, @uit, @binnen, @gratis, @naar_opslag, @naar_servers, @sinds, @bij)
    ON CONFLICT (maand, soort, id) DO UPDATE SET uit = uit + excluded.uit, binnen = binnen + excluded.binnen, gratis = gratis + excluded.gratis,
      naar_opslag = naar_opslag + excluded.naar_opslag, naar_servers = naar_servers + excluded.naar_servers, sinds = min(sinds, excluded.sinds), bij = excluded.bij`)
    .run({ uit: 0, binnen: 0, gratis: 0, naar_opslag: 0, naar_servers: 0, ...r });
}

const vraag = (svc: ClusterService, n: NodeRow) => (n.cluster_url ? rpc<Meterstand>(svc.keys.cluster, n.cluster_url, { type: "verkeer" }, 3000, n) : Promise.reject(new Error("geen adres")));

/** Op de leider, elk uur. Een server die niet antwoordt, of dit nog niet kent, komt de volgende keer; zijn teller loopt door. */
export async function verkeerRonde(svc: ClusterService, nu = Date.now(), haal: (n: NodeRow) => Promise<Meterstand | null> = async (n) => (n.id === svc.self.id ? meterstand() : vraag(svc, n).catch(() => null))) {
  if (!svc.db || featureMissing(svc, KENT)) return;
  const nodes = svc.nodes("status IN ('syncing','ready')"), standen = new Map<string, Meterstand>();
  await Promise.all(nodes.map(async (n) => { const s = await haal(n); if (s?.per && s.proces) standen.set(n.id, s); }));
  if (!standen.size) return;
  let vorige: Vorige = {};
  try { vorige = JSON.parse(svc.getSetting(LAATST) || "{}") as Vorige; } catch { /* opnieuw beginnen */ }
  const maand = maandVan(nu), start = begin(maand), plekken = opslagplekken(svc), van = new Map(nodes.flatMap((n) => [herkomst(n.cluster_url), herkomst(n.api_url)].flatMap((a) => (a ? [[a, n.id] as const] : []))));
  const erbij = new Map([...standen].map(([id, s]) => [id, bijgekomen(vorige[id], s, nu, start)])), naarServers = new Map<string, number>(), naarOpslag = new Map<string, number>();
  const plus = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  svc.db.transaction(() => {
    for (const n of nodes) for (const [adres, [uit, binnen]] of Object.entries(erbij.get(n.id)?.per ?? {})) {
      const o = plekken.get(adres), ander = van.get(adres), sinds = erbij.get(n.id)!.perSinds;
      // Wat deze server bij een ander ophaalde, heeft die ander verstuurd.
      if (ander) { plus(naarServers, n.id, uit); plus(naarServers, ander, binnen); }
      if (!o) continue;
      plus(naarOpslag, n.id, uit);
      const gratis = zelfdePlek(n, o);
      telBij(svc, { maand, soort: "opslag", id: o.id, aanbieder: o.aanbieder, regio: o.regio, uit: gratis ? 0 : binnen, gratis: gratis ? binnen : 0, binnen: uit, sinds, bij: nu });
    }
    for (const n of nodes) {
      const e = erbij.get(n.id);
      if (e) telBij(svc, { maand, soort: "server", id: n.id, aanbieder: n.provider, regio: n.region ?? "", uit: e.kaart[0], binnen: e.kaart[1], naar_opslag: naarOpslag.get(n.id) ?? 0, naar_servers: naarServers.get(n.id) ?? 0, sinds: e.sinds, bij: nu });
    }
    svc.setSettingRaw(LAATST, JSON.stringify(Object.fromEntries(nodes.flatMap((n) => (standen.has(n.id) ? [[n.id, { at: nu, stand: standen.get(n.id)! }]] : vorige[n.id] ? [[n.id, vorige[n.id]]] : [])))));
  })();
}

/** De oefening leest een hele back-up met een tijdelijke server. Die telt zelf niet mee, dus dat komt er hier bij. */
export function telGelezen(svc: ClusterService, store: StoreConfig, bytes: number, plek: { provider: string; region: string | null }, nu = Date.now()) {
  const o = opslagplekken(svc).get(adresVan(store) ?? ""), maand = maandVan(nu);
  if (!o || !bytes || featureMissing(svc, KENT)) return;
  const gratis = zelfdePlek(plek, o);
  telBij(svc, { maand, soort: "opslag", id: o.id, aanbieder: o.aanbieder, regio: o.regio, ...(gratis ? { gratis: bytes } : { uit: bytes }), sinds: nu, bij: nu });
}

// ───────── Lezen ─────────

/** Eén server of één plek met opslag, voor het scherm. Hoeveelheden in bytes; `hele` is een hele maand in dit tempo. */
export interface Verkeersregel extends Som {
  soort: "server" | "opslag"; id: string; naam: string; aanbieder: string; sinds: number; hele: number;
  /** Pas net begonnen met meten: `hele` is dan alleen wat we al zagen. */ kort: boolean;
  /** undefined = we weten niet wat deze aanbieder rekent. */ prijs?: Verkeer;
}

/** Alle servers en opslag van nu, deze maand. Van wat weg is blijft de maand bewaard, maar dat zegt niets over een hele maand. */
export function verkeerNu(svc: ClusterService, nu = Date.now()): Verkeersregel[] {
  if (!svc.db) return [];
  const maand = maandVan(nu), eerder = vorigeMaand(maand), start = begin(maand), duur = maandErna(maand) - start;
  const rijen = svc.db.prepare("SELECT * FROM netverkeer WHERE maand IN (?, ?)").all(maand, eerder) as Rij[], nodes = new Map(svc.nodes("status IN ('syncing','ready')").map((n) => [n.id, n]));
  const plekken = new Set([...opslagplekken(svc).values()].map((o) => o.id)), leeg = { uit: 0, binnen: 0, gratis: 0, naar_opslag: 0, naar_servers: 0 };
  return [...new Set(rijen.map((r) => `${r.soort}/${r.id}`))].flatMap((k): Verkeersregel[] => {
    const hier = rijen.filter((r) => `${r.soort}/${r.id}` === k), dit = hier.find((r) => r.maand === maand), vorig = hier.find((r) => r.maand === eerder), w = dit ?? vorig!, n = nodes.get(w.id);
    if (w.soort === "server" ? !n || n.provider === "manual" : !plekken.has(w.id)) return [];
    const sinds = Math.max(start, dit?.sinds ?? start), gemeten = Math.max(0, nu - sinds) + (vorig ? start - vorig.sinds : 0), uit = dit?.uit ?? 0, kort = gemeten < GENOEG;
    const a = getAdapter(w.aanbieder), regio = a?.storage?.regions.find((r) => r.id === w.regio)?.label;
    return [{ ...leeg, ...(dit ? { uit, binnen: dit.binnen, gratis: dit.gratis, naar_opslag: dit.naar_opslag, naar_servers: dit.naar_servers } : {}), soort: w.soort, id: w.id, aanbieder: w.aanbieder,
      naam: n ? place(n) : [a?.name ?? w.aanbieder, regio].filter(Boolean).join(", "), sinds: dit?.sinds ?? start, kort, hele: kort ? uit : Math.max(uit, ((uit + (vorig?.uit ?? 0)) / gemeten) * duur),
      prijs: verkeerPrijs(svc, w.soort === "server" ? "servers" : "opslag", w.aanbieder, w.regio, n?.size) }];
  }).sort((x, y) => (x.soort === y.soort ? x.naam.localeCompare(y.naam) : x.soort === "server" ? -1 : 1));
}

/** Wat een hele maand verkeer kost, per aanbieder. null = er is verkeer, maar de prijs is onbekend. */
export function verkeerPerAanbieder(regels: Verkeersregel[]): Map<string, number | null> {
  const uit = new Map<string, number | null>(), deel = (r: Verkeersregel) => ({ gb: r.hele / 1e9, vrij: r.prijs?.vrij });
  for (const id of new Set(regels.map((r) => r.aanbieder))) {
    const van = regels.filter((r) => r.aanbieder === id), servers = van.filter((r) => r.soort === "server"), opslag = van.filter((r) => r.soort === "opslag");
    // Telt een aanbieder servers en opslag samen, dan is er ook maar één gratis deel.
    const groepen = van[0].prijs?.per === "account" ? [van] : [servers, opslag];
    uit.set(id, groepen.filter((g) => g.length).reduce<number | null>((a, g) => { const k = verkeerKost(g.map(deel), g[0].prijs); return a === null || k === null ? null : a + k; }, 0));
  }
  return uit;
}

export const verkeerErbij = (regels: Verkeersregel[]): Erbij => new Map([...verkeerPerAanbieder(regels)].map(([id, verkeer]) => [id, { verkeer }]));
