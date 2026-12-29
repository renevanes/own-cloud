/**
 * Het tweede deel van de oefening (soort.ts): kan je cloud ook echt bij een andere aanbieder verder? Op de leider van je echte cloud. Er gaat niets van je
 * eigen gegevens mee: het is een kleine cloud met verzonnen gegevens (proefcloud.ts), een eigen hoofdsleutel en een eigen naam. Hij gebruikt dezelfde code
 * als Beheer en je cloud zelf wanneer het echt nodig is. De stappen:
 *
 *   opslag    opslag laten maken bij een aanbieder waar dat kan met de sleutel die je cloud al heeft; anders een tijdelijke map in een opslag van nu
 *   begin     een server huren waar de proefcloud begint, of verdergaat uit die opslag
 *   wacht     wachten tot hij draait en zegt dat alles van de vorige plekken er is
 *   slot      de oude server weer aanzetten: die hoort op slot te gaan, en de nieuwe gaat door. Daarna gaat de oude weg
 *   uit       de server uitzetten, zoals bij een storing, en dan weer `begin` op de volgende plek
 *   opruimen  servers en opslag weg
 *
 * Net als in regie.ts wordt de stand bewaard vóórdat er iets besteld wordt, staat opruimen los van de uitslag, en zetten de servers zichzelf uit als
 * niemand ze weghaalt.
 */
import crypto from "node:crypto";
import { getAdapter } from "../adapters.js";
import { findLeader, provisionFirstNode, readManifest } from "../admin.js";
import { naOefening, ritme, SOORT, toen, uitslagen, type Toen } from "../backupdoelen.js";
import { bereik } from "../bereik.js";
import { DEFAULT_POLICY, keysFor, type ClusterConfig } from "../config.js";
import { deriveKey, openJson, sealJson } from "../crypto.js";
import { isNotLeader } from "../fence.js";
import { imageSource } from "../jobs.js";
import { maakOpslag, wensVoor } from "../opslagmaken.js";
import { place } from "../places.js";
import type { ClusterService } from "../service.js";
import { opVolgorde } from "../startopslag.js";
import { makeStore, type StoreConfig } from "../stores.js";
import { noteerTijdelijk } from "../tijdelijk.js";
import { rpc } from "../transport.js";
import { GeenVoorraad } from "../voorraad.js";
import { zetDicht } from "./dicht.js";
import { overstapgroep } from "./groep.js";
import { bedrag, kanOverstap, type KanOverstap, type Plek, type WaaromOverstap } from "./overstapkeuze.js";
import { geheim, kiesMap, onthoudRest, tijdelijk, wis } from "./regie.js";
import { pakUit, PLEKVAK, type Melding } from "./soort.js";

const INST = "overstap", LATER = "overstap_later", OOIT = "overstap_ooit";
/** Zo heet een uitslag in cluster_events. */
export const SOORT_OVERSTAP = "oefening-overstap";
const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
const snel = () => process.env.CLUSTER_FAST === "1";
/** Een nieuwe server moet zich binnen deze tijd melden, daarna nooit langer stil zijn, en een oude cloud moet binnen deze tijd op slot. */
const EERSTE_TEKEN = () => (snel() ? 2 : 30) * MIN, STIL = () => (snel() ? 1 : 10) * MIN, SLOT = () => (snel() ? 1 : 15) * MIN;
/** Zo lang mag het maken van opslag duren. Bij UpCloud duurde het in het echt een kwartier. */
const OPSLAG_MS = 75 * MIN;

export type FaseOverstap = "opslag" | "begin" | "wacht" | "slot" | "uit" | "opruimen";
/** Waar het misging. */
export type WaarOverstap = "opslag" | "server" | "starten" | "gegevens" | "uit" | "slot" | "tijd";
interface Server extends Plek {
  id?: string; besteld: number; serverId?: string; clusterUrl?: string; leeft?: number; klaar?: number;
  /** Zoveel dingen van de vorige plekken moesten er zijn, en zoveel waren er. */ hoort?: number; er?: number;
  /** Het laatste getal dat deze plek bevestigd heeft; de volgende hoort het te hebben. */ tel?: number;
  uit?: number; aan?: number; /** Zover was de nieuwe toen de oude terugkwam. */ telBijTerug?: number; slot?: Melding["slot"]; weg?: number;
}
interface Nieuw { aanbieder: string; plek: string; naam: string; bucket: string; uur: number; begin: number; ms?: number; poging?: number; fout?: string }
export interface StandOverstap {
  id: string; begin: number; /** Uiterlijk dan stopt hij, zodat hij nooit meer kost dan de grens. */ tot: number; uren: number; fase: FaseOverstap; sinds: number; vanzelf: boolean;
  route: Plek[][]; /** De hoeveelste plek nu aan de beurt is. */ nr: number; /** De hoeveelste mogelijkheid op die plek. */ keus: number; servers: Server[];
  /** Opslag die hij zelf liet maken. */ nieuw?: Nieuw; /** Of een tijdelijke map in een opslag van nu. `blijft`: daar mag je cloud niets wissen. */ map?: { via: string; blijft?: true };
  /** De sleutels van die opslag, op slot. */ kluis?: string; gemeld?: number;
}
/** Wat er van een uitslag bewaard blijft. Tijden in ms. */
export interface RijOverstap {
  ok: boolean; stap?: WaarOverstap; detail: string; durationMs: number; kosten: number; toen: Toen;
  opslag: { plek: string; aanbieder?: string; ms?: number; fout?: string }; plekken: { plek: string; aanbieder: string; klaar?: number; hoort?: number; er?: number; /** Ging hij echt uit voordat de volgende begon? */ uit?: boolean; slot?: Melding["slot"] }[];
}

const lees = <T = StandOverstap>(svc: Pick<ClusterService, "getSetting">, naam = INST): T | null => { try { return JSON.parse(svc.getSetting(naam) || "null") as T | null; } catch { return null; } };
export const overstap = (svc: Pick<ClusterService, "getSetting">) => lees(svc);
const kluisslot = (svc: ClusterService, s: Pick<StandOverstap, "id">) => deriveKey(svc.keys.master!, `oefening:${s.id}:opslag`);

// ───────── Beginnen en stoppen ─────────

const eerder = (svc: ClusterService) => uitslagen<RijOverstap>(svc.db!, SOORT_OVERSTAP, 50);
/** De laatste uitslagen, de nieuwste eerst. */
export const uitslagenOverstap = (svc: ClusterService, hooguit = 10) => eerder(svc).filter((e) => e.rijen[0]).slice(0, hooguit).map((e) => ({ at: e.ts, ...e.rijen[0] }));

/** Kan het nu, langs welke plekken, en wat kost het ongeveer? Samen met de oefening zonder je servers blijft het onder de grens per keer. */
export async function kan(svc: ClusterService): Promise<KanOverstap | { waarom: WaaromOverstap; prijs?: number }> {
  const goed = new Map<string, number>();
  for (const e of eerder(svc)) if (e.level === "info") for (const p of e.rijen[0]?.plekken ?? []) if (!goed.has(p.aanbieder)) goed.set(p.aanbieder, e.ts);
  const vorige = uitslagen<{ oefening?: unknown; kosten?: number }>(svc.db!, SOORT.ramp, 20).find((g) => g.rijen[0]?.oefening), recent = vorige && Date.now() - vorige.ts < Math.max(30, ritme(svc, "ramp") - 10) * DAG;
  return kanOverstap(svc, goed, recent ? vorige.rijen[0].kosten ?? 0 : 0);
}

/** Zet hem klaar; de eerstvolgende ronde begint. Geeft terug waarom het niet kan. */
export async function beginOverstap(svc: ClusterService, vanzelf: boolean, nu = Date.now()): Promise<WaaromOverstap | null> {
  if (lees(svc)) return "bezig";
  const k = await kan(svc);
  if ("waarom" in k) return k.waarom;
  const id = crypto.randomBytes(5).toString("hex"), s: StandOverstap = { id, begin: nu, tot: nu + k.uren * UUR, uren: k.uren, fase: "opslag", sinds: nu, vanzelf, route: k.route, nr: 0, keus: 0, servers: [] };
  if (k.opslag) {
    const { wens } = wensVoor(geheim(svc, s, "sleutel"), getAdapter(k.opslag.aanbieder)!, k.opslag.plek, true);
    s.nieuw = { ...k.opslag, naam: wens.bucket, bucket: wens.bucket, begin: nu };
  } else if (!(await inMap(svc, s))) return "opslag";
  if (lees(svc) || !svc.raft.isLeader()) return "bezig"; // intussen al begonnen
  // Wat er na een storing ooit nog kan staan, zodat het later alsnog weggaat.
  svc.setSettingRaw(OOIT, JSON.stringify({ aanbieders: [...new Set(k.route.flat().map((p) => p.provider))], ...(s.nieuw ? { nieuw: s.nieuw } : {}) } satisfies Ooit));
  svc.setSettingRaw(INST, JSON.stringify(s));
  svc.event("oefening", `De oefening met overstappen begint: een kleine proefcloud met verzonnen gegevens gaat langs ${k.route.map((l) => place(l[0])).join(", ")}`);
  return null;
}
interface Ooit { aanbieders: string[]; nieuw?: Nieuw }

/** De eigenaar stopt hem, of je cloud gaat slapen. Dat is geen uitslag; alles gaat meteen weg. */
export function stopOverstap(svc: ClusterService, nu = Date.now()): boolean {
  const s = lees(svc);
  if (!s || s.fase === "opruimen") return false;
  svc.setSettingRaw(INST, JSON.stringify({ ...s, fase: "opruimen", sinds: nu })); svc.setSettingRaw(LATER, String(nu));
  svc.event("oefening", "De oefening met overstappen is gestopt. De tijdelijke servers gaan weg");
  return true;
}
/** De volgende keer, in hetzelfde ritme als de oefening zonder je servers; 0 = nu, null = nooit vanzelf. */
export const volgendeOverstap = (svc: ClusterService) => naOefening(ritme(svc, "ramp"), eerder(svc), Number(svc.getSetting(LATER) || 0));

// ───────── De ronde ─────────

const bezig = new WeakSet<ClusterService>();
/** Om de tien seconden op de leider, naast de hoofdlus. */
export async function overstapRonde(svc: ClusterService, nu = Date.now()) {
  if (!svc.db || svc.cfg.oefening || !svc.keys.master || bezig.has(svc)) return;
  bezig.add(svc);
  try {
    const s = lees(svc);
    if (s) return await stap(svc, s, nu);
    const ooit = lees<Ooit>(svc, OOIT);
    if (!ooit || !svc.due("overstapresten", 6 * UUR)) return;
    // Blijft er na een storing toch iets staan, dan verdwijnt het hier.
    for (const a of ooit.aanbieders) if (svc.cfg.providers[a]) await wis(svc, a, [], overstapgroep(svc.cfg.cluster));
    if (ooit.nieuw) await opslagWeg(svc, ooit.nieuw);
  } finally { bezig.delete(svc); }
}

class Mis extends Error { constructor(readonly waar: WaarOverstap, tekst: string) { super(tekst); } }
/** false = hij is intussen gestopt, en er is niets bewaard. */
type Bewaar = (w?: Partial<StandOverstap>) => boolean;

async function stap(svc: ClusterService, s: StandOverstap, nu: number) {
  const bewaar: Bewaar = (w = {}) => { Object.assign(s, w); const er = lees(svc), mag = er?.id === s.id && er.fase !== "opruimen"; if (mag) svc.setSettingRaw(INST, JSON.stringify(s)); return mag; };
  if (s.fase === "opruimen") return ruimOp(svc, s, nu);
  try {
    if (nu > s.tot) throw new Mis("tijd", `de oefening duurde langer dan ${s.uren} uur`);
    await STAPPEN[s.fase](svc, s, bewaar, (fase, w = {}) => void bewaar({ ...w, fase, sinds: Date.now() }));
  } catch (e) {
    if (isNotLeader(e) || !svc.raft.isLeader()) return; // de volgende leider gaat verder
    if (!(e instanceof Mis)) { console.error("oefening met overstappen:", (e as Error).message); return; } // even geen antwoord: de volgende ronde weer
    uitslag(svc, s, e);
  }
}

/** Neemt een tijdelijke map in een opslag van nu. false = er is geen opslag die nu iets aanneemt. */
async function inMap(svc: ClusterService, s: StandOverstap): Promise<boolean> {
  const m = await kiesMap(svc, opVolgorde(svc.stores.filter((x) => !x.config.eigen), svc.opslagStil), s.id);
  if (m) s.map = { via: m.via.name, ...(m.blijft ? { blijft: true } : {}) };
  return !!m;
}
/** Het maken loopt door terwijl de rondes verdergaan, want dat kan lang duren. `klaar` zodra er iets uit kwam. */
const maken = new WeakMap<ClusterService, { id: string; klaar?: { store: StoreConfig } | { fout: string } }>();
function maakNu(svc: ClusterService, s: StandOverstap) {
  const n = s.nieuw!, a = getAdapter(n.aanbieder)!, loopt: NonNullable<ReturnType<typeof maken.get>> = { id: s.id };
  maken.set(svc, loopt);
  void maakOpslag(a, svc.cfg.providers[n.aanbieder] ?? {}, wensVoor(geheim(svc, s, "sleutel"), a, n.plek, true).wens, snel() ? { wachtMs: 100, maxMs: 5000 } : {})
    .then(({ store }) => { loopt.klaar = { store }; }, (e) => { loopt.klaar = { fout: (e as Error).message.slice(0, 250) }; });
}

/** De instellingen van de proefcloud, zoals Beheer ze van je echte cloud heeft. */
function instellingen(svc: ClusterService, s: StandOverstap, plek?: Plek): ClusterConfig {
  let store: StoreConfig;
  if (s.kluis) store = openJson<StoreConfig>(kluisslot(svc, s), Buffer.from(s.kluis, "base64"), "opslag");
  else {
    const via = svc.stores.find((x) => x.name === s.map?.via);
    if (!via) throw new Mis("opslag", "de opslagplaats is intussen losgekoppeld");
    store = tijdelijk(via, s);
  }
  return {
    cluster: overstapgroep(svc.cfg.cluster), nodeId: "", kind: "data", masterKey: geheim(svc, s, "sleutel"), clusterPort: svc.cfg.clusterPort, advertise: { clusterUrl: "" }, seeds: [], bootstrapLeader: true,
    stores: [store], providers: plek ? { [plek.provider]: svc.cfg.providers[plek.provider] } : {}, dns: [], image: {}, appEnv: {},
    policy: { ...DEFAULT_POLICY, autoHeal: false, minDataNodes: 1, witnesses: 0, segmentEverySec: snel() ? 1 : DEFAULT_POLICY.segmentEverySec, placement: plek ? [{ provider: plek.provider, region: plek.region, size: plek.size, kind: "data" }] : [] },
  };
}

/** Het laatste levensteken per server, op onze eigen klok. Een nieuwe leider begint opnieuw te tellen. */
const gehoord = new Map<string, { at: number; nu: number }>();
/** Wat de proefcloud op plek `nr` het laatst liet weten. `sinds`: vanaf dan telt stilte. */
async function hoor(c: ClusterConfig, s: StandOverstap, nr: number, sinds: number, bewaar: Bewaar): Promise<Melding | null> {
  const x = s.servers[nr], vak = PLEKVAK[nr], b = await makeStore(c.stores[0]).getBuffer(`stand/${vak}.enc`), m = b && pakUit<Melding>(c.masterKey!, vak, b), nu = Date.now();
  if (!m) { if (nu - sinds > EERSTE_TEKEN()) throw new Mis("server", `de server in ${place(x)} kwam niet op gang`); return null; }
  const g = gehoord.get(x.id!) ?? { at: 0, nu }; gehoord.set(x.id!, g);
  if (m.at !== g.at) Object.assign(g, { at: m.at, nu });
  if (nu - Math.max(g.nu, sinds) > STIL()) throw new Mis(s.fase === "slot" ? "slot" : "starten", `de server in ${place(x)} liet niets meer horen`);
  if (!x.leeft) { x.leeft = nu; bewaar(); }
  if (m.stap === "mis") throw new Mis(s.fase === "slot" && nr < s.nr ? "slot" : m.bij === "nakijken" ? "gegevens" : "starten", `${place(x)}: ${m.fout ?? "onbekend"}`);
  return m;
}

const STAPPEN: Record<Exclude<FaseOverstap, "opruimen">, (svc: ClusterService, s: StandOverstap, bewaar: Bewaar, naar: (fase: FaseOverstap, w?: Partial<StandOverstap>) => void) => Promise<void>> = {
  async opslag(svc, s, bewaar, naar) {
    const n = s.nieuw;
    if (!n || s.map) return naar("begin");
    const loopt = maken.get(svc);
    if (loopt?.id !== s.id) return maakNu(svc, s);
    if (!loopt.klaar) { if (Date.now() - n.begin > OPSLAG_MS) loopt.klaar = { fout: "het duurde te lang" }; return; }
    maken.delete(svc);
    if ("store" in loopt.klaar) return naar("begin", { kluis: sealJson(kluisslot(svc, s), loopt.klaar.store, "opslag").toString("base64"), nieuw: { ...n, ms: Date.now() - n.begin } });
    const poging = (n.poging ?? 0) + 1;
    console.error("oefening met overstappen, opslag maken:", loopt.klaar.fout);
    if (poging < 3 && Date.now() - n.begin < OPSLAG_MS) return void bewaar({ nieuw: { ...n, poging } });
    // Dit deel is mislukt. De rest van de oefening gaat gewoon door in een map van nu: dan weet je daar ook meer van.
    if (!(await inMap(svc, s))) throw new Mis("opslag", loopt.klaar.fout);
    naar("begin", { nieuw: { ...n, poging, fout: loopt.klaar.fout } });
  },

  async begin(svc, s, bewaar, naar) {
    if (s.servers[s.nr]) throw new Mis("server", "het bestellen van een server werd onderbroken"); // opruimen vindt hem op naam
    const vorige = s.servers[s.nr - 1], plek = s.route[s.nr].slice(s.keus).find((p) => !(vorige && p.provider === vorige.provider && p.region === vorige.region));
    if (!plek) throw new Mis("server", `bij ${place(s.route[s.nr][0])} en de andere plekken van die aanbieder is nu geen server over`);
    const c = instellingen(svc, s, plek), m = s.nr ? await readManifest(c) : null;
    if (s.nr && !m) throw new Error("de stand van de proefcloud is nu niet te lezen");
    const x: Server = { ...plek, besteld: Date.now() };
    if (!bewaar({ servers: [...s.servers, x] })) return;
    try {
      const r = await provisionFirstNode(c, { ...plek, term: m ? m.term + 1 : 0, ...(m ? { adminOverride: { settings: {}, nietVanzelf: true }, oudBewaren: true } : {}),
        oefening: { uren: s.uren + 1, deel: { rol: "overstap", nr: s.nr }, programma: (nodeId, via) => imageSource(svc, opVolgorde(svc.stores, svc.opslagStil)[0] ?? via, nodeId, via) } });
      Object.assign(x, { id: r.nodeId, serverId: r.info.serverId, clusterUrl: r.clusterUrl });
    } catch (e) {
      if (!(e instanceof GeenVoorraad)) throw new Mis("server", `de aanbieder maakte geen server: ${(e as Error).message.slice(0, 200)}`);
      return void bewaar({ servers: s.servers.slice(0, s.nr), keus: s.route[s.nr].indexOf(plek) + 1 }); // even niets over: de volgende ronde ergens anders
    }
    naar("wacht");
    void zetDicht(svc.provider(plek.provider), x.serverId!, svc.cfg.clusterPort, () => { const er = lees(svc); return er?.id === s.id && er.fase !== "opruimen" && svc.raft.isLeader(); });
  },

  async wacht(svc, s, bewaar, naar) {
    const x = s.servers[s.nr], vorige = s.servers[s.nr - 1], m = await hoor(instellingen(svc, s), s, s.nr, x.besteld, bewaar);
    if (m?.stap !== "klaar" || !m.proef) return;
    Object.assign(x, { klaar: Date.now(), hoort: m.proef.hoort, er: m.proef.er });
    if (m.proef.er < m.proef.hoort) throw new Mis("gegevens", `in ${place(x)} waren ${m.proef.er} van de ${m.proef.hoort} dingen meegekomen`);
    if (vorige && m.proef.vond < (vorige.tel ?? 0)) throw new Mis("gegevens", `in ${place(x)} ontbraken ${vorige.tel! - m.proef.vond} bevestigde wijzigingen`);
    naar(vorige ? "slot" : "uit");
  },

  async slot(svc, s, bewaar, naar) {
    const c = instellingen(svc, s), oud = s.servers[s.nr - 1], x = s.servers[s.nr], p = svc.provider(oud.provider);
    if (!oud.aan) {
      if (oud.uit) await p.power!(oud.serverId!, true);
      const nu = await hoor(c, s, s.nr, Date.now(), bewaar);
      oud.aan = Date.now(); oud.telBijTerug = nu?.tel ?? 0; return void bewaar();
    }
    if (!oud.slot) {
      const m = await hoor(c, s, s.nr - 1, oud.aan, bewaar);
      if (m?.slot) { oud.slot = m.slot; bewaar(); return; }
    } else {
      // Niet alleen wat hij zelf zegt: van buiten moet te zien zijn dat hij op slot staat, en dat de nieuwe de enige is die doorgaat.
      const st = await rpc<{ opgevolgd?: boolean }>(keysFor(c).cluster, oud.clusterUrl!, { type: "status" }, 3000).catch(() => null);
      const leider = await findLeader(c, [oud.clusterUrl!, x.clusterUrl!]), stand = await readManifest(c), nieuw = await hoor(c, s, s.nr, 0, bewaar);
      if (st?.opgevolgd && leider?.url === x.clusterUrl && stand?.leader === x.id && (nieuw?.tel ?? 0) > oud.telBijTerug!) {
        await p.destroy(oud.serverId!); oud.weg = Date.now(); bewaar();
        return s.route[s.nr + 1] ? naar("uit") : uitslag(svc, s, null);
      }
    }
    if (Date.now() - oud.aan > SLOT()) throw new Mis("slot", oud.slot ? `na het slot in ${place(oud)} ging de nieuwe in ${place(x)} niet goed verder` : `de oude in ${place(oud)} ging niet op slot`);
  },

  async uit(svc, s, bewaar, naar) {
    const c = instellingen(svc, s), x = s.servers[s.nr], p = svc.provider(x.provider);
    if (p.power && !x.uit) { await p.power(x.serverId!, false); x.uit = Date.now(); bewaar(); }
    // Pas nu lezen: tot het laatste moment kan er nog iets bevestigd zijn.
    const m = await hoor(c, s, s.nr, Date.now(), bewaar), stand = await readManifest(c);
    // Zoals Beheer het ziet voordat het ergens anders verdergaat.
    if (x.uit && stand && (await bereik(c, stand, null)) !== "weg") { if (Date.now() - x.uit > STIL()) throw new Mis("uit", `de server in ${place(x)} bleef antwoorden terwijl hij uit staat`); return; }
    x.tel = m?.tel ?? 0;
    naar("begin", { nr: s.nr + 1, keus: 0 });
  },
};

const uren = (van: number, tot: number) => Math.ceil(Math.max(1, tot - van) / UUR);
/** Wat hij tot nu toe kostte; elk begonnen uur telt. */
const besteed = (s: StandOverstap, nu: number, van?: string) => {
  const n = s.nieuw && (!van || s.nieuw.aanbieder === van) ? { uur: s.nieuw.uur, uren: uren(s.nieuw.begin, nu) } : { uur: 0, uren: 0 };
  return bedrag(s.servers.filter((x) => !van || x.provider === van).map((x) => ({ uur: x.uur, uren: uren(x.besteld, x.weg ?? nu) })), n);
};
/** Schrijft op wat eruit kwam, en begint in dezelfde wijziging met opruimen. */
function uitslag(svc: ClusterService, s: StandOverstap, mis: Mis | null, nu = Date.now()) {
  if (lees(svc)?.fase === "opruimen") return; // intussen gestopt
  const n = s.nieuw, fout = mis ?? (n?.fout ? new Mis("opslag", n.fout) : null), a = n && getAdapter(n.aanbieder);
  const rij: RijOverstap = { ok: !fout, ...(fout ? { stap: fout.waar } : {}), detail: fout?.message ?? "", durationMs: nu - s.begin, kosten: besteed(s, nu), toen: toen(svc),
    opslag: n ? { plek: `${a?.storage?.maken?.plekken?.find((p) => p.id === n.plek)?.label ?? n.plek} (${a?.name ?? n.aanbieder})`, aanbieder: n.aanbieder, ...(n.ms ? { ms: n.ms } : {}), ...(n.fout ? { fout: n.fout } : {}) } : { plek: s.map!.via },
    plekken: s.servers.map((x) => ({ plek: place(x), aanbieder: x.provider, ...(x.klaar ? { klaar: x.klaar - x.besteld, hoort: x.hoort, er: x.er } : {}), ...(x.uit ? { uit: true } : {}), ...(x.slot ? { slot: x.slot } : {}) })) };
  svc.db!.transaction(() => {
    for (const van of new Set([...s.servers.map((x) => x.provider), ...(n ? [n.aanbieder] : [])])) noteerTijdelijk(svc, { at: nu, aanbieder: van, wat: "oefening", bedrag: besteed(s, nu, van) });
    const verder = s.servers.slice(1).map(place).join(", ");
    svc.event(SOORT_OVERSTAP, mis ? `De oefening met overstappen mislukte: ${mis.message}` : fout ? `Bij de oefening met overstappen lukte het maken van opslag niet: ${fout.message.replace(/\.$/, "")}. De rest lukte wel` : `De oefening met overstappen is gelukt: de proefcloud ging verder in ${verder}, en de oude ging steeds op slot`, fout ? "error" : "info", [rij]);
    svc.setSettingRaw(INST, JSON.stringify({ ...s, fase: "opruimen", sinds: nu }));
  })();
}

// ───────── Opruimen ─────────

/** De opslag die de proefcloud liet maken weer weg. Nooit iets wat bij je eigen cloud hoort. */
async function opslagWeg(svc: ClusterService, n: Nieuw): Promise<boolean> {
  const velden = svc.cfg.providers[n.aanbieder], weg = getAdapter(n.aanbieder)?.storage?.maken?.weg;
  if (!velden || !weg) return true;
  if (svc.cfg.stores.some((x) => x.bucket === n.bucket)) throw new Error("deze opslag is van je eigen cloud");
  return weg(velden, { naam: n.naam, bucket: n.bucket });
}

async function ruimOp(svc: ClusterService, s: StandOverstap, nu: number) {
  const bij = [...new Set(s.route.flat().map((x) => x.provider))], los = [...new Set([...bij, ...(s.nieuw ? [s.nieuw.aanbieder] : [])])].filter((a) => !svc.cfg.providers[a]);
  try {
    // Een bestelling die nog liep toen de leiding wisselde, kan later alsnog een server worden: dan een tijd blijven kijken.
    let klaar = !s.servers.some((x) => !x.serverId && nu - x.besteld < 15 * MIN);
    for (const a of bij) if (!los.includes(a) && !(await wis(svc, a, s.servers.flatMap((x) => (x.provider === a && x.serverId && !x.weg ? [x.serverId] : [])), overstapgroep(svc.cfg.cluster)))) klaar = false;
    // Eerst de servers: zolang er een draait, schrijft hij nog in de opslag. Wordt die opslag nu nog gemaakt, dan ook daarna nog eens kijken.
    if (!klaar) return;
    const loopt = maken.get(svc);
    if (s.nieuw && (!(await opslagWeg(svc, s.nieuw)) || (loopt?.id === s.id && !loopt.klaar))) return;
    maken.delete(svc);
    const via = svc.stores.find((x) => x.name === s.map?.via);
    if (via && !s.map!.blijft) { const map = makeStore(tijdelijk(via, s)); for (const o of await map.list("")) await map.delete(o.key); onthoudRest(svc, via, s.id); }
    for (const x of s.servers) if (x.id) gehoord.delete(x.id);
    svc.setSettingRaw(INST, "");
    if (los.length) svc.event("oefening", `De koppeling met ${los.map((a) => getAdapter(a)?.name ?? a).join(", ")} is weg terwijl er een oefening liep. Kijk daar of er nog een tijdelijke server of opslag staat, want dan kost die geld`, "error");
    else svc.event("oefening", s.map?.blijft ? `De tijdelijke servers van de oefening zijn weg. De versleutelde bestanden ervan blijven in ${s.map.via} staan, want daar mag je cloud niets wissen` : "De tijdelijke servers en de opslag van de oefening met overstappen zijn weg");
  } catch (e) {
    if (isNotLeader(e)) return;
    console.error("oefening met overstappen opruimen:", (e as Error).message);
    if (nu - s.sinds < 30 * MIN || nu - (s.gemeld ?? 0) < DAG) return;
    svc.setSettingRaw(INST, JSON.stringify({ ...s, gemeld: nu }));
    svc.event("oefening", `Een tijdelijke server of opslag van de oefening bij ${[...new Set([...bij, ...(s.nieuw ? [s.nieuw.aanbieder] : [])])].map((a) => getAdapter(a)?.name ?? a).join(", ")} is nog niet weg. Je cloud blijft het proberen. Kijk bij je aanbieder of er nog iets staat, want dan kost het geld`, "error");
  }
}
