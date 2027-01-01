/**
 * De regie van een oefening (soort.ts), op de leider van je echte cloud. De stappen:
 *
 *   eerste    een lege server huren en hem vertellen uit welke back-up hij je cloud moet halen
 *   terug     wachten tot alles terug is en elk onderdeel opent
 *   tweede    een tweede server erbij, als reserve
 *   bij       wachten tot de reserve alles heeft
 *   uitval    de eerste server weghalen, en wachten tot de reserve het heeft overgenomen en alles nog opent
 *   opruimen  servers en tijdelijke bestanden weg
 *
 * De stand wordt bewaard vóórdat er een server gemaakt wordt. Wisselt de leiding of herstart de cloud, dan gaat de volgende dus verder of ruimt hij op.
 * Opruimen staat los van de uitslag en houdt pas op als de aanbieder zegt dat er niets meer is. De tijdelijke servers heten naar een eigen groep
 * (`groep`), zodat ze nooit te verwarren zijn met je echte servers, en ze zetten zichzelf uit als niemand ze weghaalt.
 *
 * Een update wacht niet op een oefening: die gaat op eigen servers gewoon door. Andersom begint er geen oefening zolang er een update loopt.
 */
import crypto from "node:crypto";
import { toegestaan } from "../aanbiederkeuze.js";
import { plekkenAan } from "../aanbiedereigen.js";
import { nieuweServers } from "../geenieuwe.js";
import { getAdapter } from "../adapters.js";
import { SOORT, perPlek, toen, volgendeOefening } from "../backupdoelen.js";
import { kijkNa, type Nagekeken } from "../backupheel.js";
import { userData } from "../cloudinit.js";
import { DEFAULT_POLICY, type ClusterConfig, type Placement } from "../config.js";
import { deriveKey, sealJson } from "../crypto.js";
import { isNotLeader } from "../fence.js";
import { imageSource } from "../jobs.js";
import { place } from "../places.js";
import { misZin } from "../recovery.js";
import { lijst, prijsBij, serverPrijs } from "../prijzen.js";
import { schijfNu } from "../schijfnodig.js";
import type { ServerInfo } from "../providers.js";
import { schijfBij } from "../schijfmaat.js";
import type { ClusterService } from "../service.js";
import { opVolgorde } from "../startopslag.js";
import { kanBijOefening } from "../opslagstem/leden.js";
import { kenmerk, makeStore, type ObjectStore } from "../stores.js";
import { heeftInhoud } from "../testuitslag.js";
import { noteerTijdelijk } from "../tijdelijk.js";
import { telGelezen } from "../verkeerstand.js";
import { zetDicht } from "./dicht.js";
import { oefengroep } from "./groep.js";
import { pakUit, VAK, verpak, type Lid, type Melding, type Oefening, type Scheids } from "./soort.js";
import { magNieuw } from "../toets/eisen.js";

const INST = "oefening", GRENS = "oefening_grens", LATER = "oefening_later", OOIT = "oefening_ooit", REST = "oefening_rest";
const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
/** Euro per keer. */
export const GRENZEN = [0.5, 1, 2, 5, 10], GRENS_GEWOON = 1;
/** Zo lang mag een oefening hooguit duren, ook als hij niets kost. */
const LANGST = 12;
const snel = () => process.env.CLUSTER_FAST === "1";
/** Een nieuwe server moet zich binnen deze tijd melden, en daarna nooit langer stil zijn. */
const EERSTE_TEKEN = () => (snel() ? 2 * MIN : 30 * MIN), STIL = () => (snel() ? MIN : 10 * MIN);

interface Server { id: string; /** Toen is hij besteld. */ besteld?: number; serverId?: string; clusterUrl?: string; /** Zijn configuratie staat klaar. */ klaargezet?: boolean; /** Het eerste levensteken. */ leeft?: number; weg?: number }
export type Fase = "eerste" | "terug" | "tweede" | "bij" | "uitval" | "opruimen";
/** Waar het misging, voor de uitslag. */
export type Waar = "server" | "database" | "bestanden" | "starten" | "achter" | "reserve" | "overname" | "tijd";
export interface Stand {
  id: string; begin: number; /** Uiterlijk dan stopt hij, zodat hij nooit meer kost dan de grens. */ tot: number; uren: number; fase: Fase; sinds: number; vanzelf: boolean;
  bron: string; via: string; /** In die opslag mag je cloud niets wissen: de tijdelijke map blijft staan. */ blijft?: boolean; plek: Placement; /** Per server per uur. */ uurprijs: number; /** Zover was die back-up toen de oefening begon. */ seq: number;
  eerste: Server; tweede: Server; getuige: string; gedaan?: number; van?: number; stap?: Melding["stap"]; terug?: Melding; /** Wat je cloud zelf vond bij de bestanden die niet goed terugkwamen. */ na?: Nagekeken; tel?: number;
  tijden: Partial<Record<"server" | "terug" | "reserve", number>>; /** Wie de derde stem had. */ scheids?: Scheids; gemeld?: number;
}

const lees = (svc: ClusterService): Stand | null => { try { return JSON.parse(svc.getSetting(INST) || "null") as Stand | null; } catch { return null; } };
const groep = (svc: ClusterService) => oefengroep(svc.cfg.cluster);
/** Alles wat geheim is aan een oefening volgt uit de hoofdsleutel en het nummer, zodat het nergens hoeft te staan. Terugrekenen kan niet. */
export const geheim = (svc: ClusterService, s: Pick<Stand, "id">, waarvoor: string) => deriveKey(svc.keys.master!, `oefening:${s.id}:${waarvoor}`).toString("hex");
const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export const grens = (svc: Pick<ClusterService, "getSetting">) => { const n = Number(svc.getSetting(GRENS)); return GRENZEN.includes(n) ? n : GRENS_GEWOON; };
export const zetGrens = (svc: Pick<ClusterService, "setSettingRaw">, euro: number) => svc.setSettingRaw(GRENS, String(euro));

// ───────── Kan het, waar, en wat kost het? ─────────

export type Waarom = /** Geen aanbieder waar je cloud zelf servers kan huren. */ "aanbieder" | /** Geen opslagplaats bij een aanbieder die nu iets aanneemt. */ "opslag" | "leeg" | /** Eerst moet een volledige proef gelukt zijn. */ "bewijs" | "prijs" | "grens" | "bezig";
export interface Kan { plek: Placement; uurprijs: number; uren: number; prijs: number; bron: ObjectStore; /** Waar de tijdelijke map kan komen, de beste eerst. */ via: ObjectStore[] }

export const bezigMet = (svc: ClusterService) => !!svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type IN ('update', 'spawn', 'move', 'remove', 'sleep')").get();

/** Uit welke back-up: een waarvan de volledige proef gelukt is, en dan degene die het langst niet zo geoefend is. Een eigen machine alleen als er niets anders is. */
function kiesBron(svc: ClusterService): ObjectStore | null {
  const bewezen = new Map(perPlek(svc, "terug").map((p) => [p.store, p.laatst?.uit === "goed"])), geoefend = new Map(perPlek(svc, "ramp").map((p) => [p.store, p.gelukt ?? 0]));
  return svc.stores.filter((s) => bewezen.get(s.name)).sort((a, b) => Number(!!a.config.eigen) - Number(!!b.config.eigen) || geoefend.get(a.name)! - geoefend.get(b.name)!)[0] ?? null;
}

/** Waar de servers komen: het liefst bij een andere aanbieder dan je hoofdserver, en daarbinnen de goedkoopste waar alles op past. */
async function kiesPlek(svc: ClusterService): Promise<{ plek: Placement; uurprijs: number | null } | null> {
  const hier = svc.nodes("status = 'ready'").find((n) => n.id === svc.self.id)?.provider, er = svc.nodes("status = 'ready' AND kind = 'data'").filter((n) => n.region && n.size).map((n): Placement => ({ provider: n.provider, region: n.region!, size: n.size!, country: n.country ?? undefined }));
  const plekken = nieuweServers(plekkenAan(toegestaan(magNieuw(svc), [...svc.policy().placement, ...er])), "data").filter((p) => (!p.kind || p.kind === "data") && svc.cfg.providers[p.provider]);
  // Op je server staan grote oude bestanden soms niet meer; hier komt alles terug.
  const nodig = schijfNu(Math.max(0, ...(svc.verdeling?.opslag ?? []).map((o) => Object.values(o.bytes).reduce((a, b) => a + b, 0) - svc.verdeling!.server.bytes)));
  const uit = (await Promise.all(plekken.map(async (p) => {
    const l = await lijst(svc, p.provider, p.region, 7 * DAG).catch(() => null), schijf = schijfBij(getAdapter(p.provider)?.servers?.schijf, svc.cfg.providers[p.provider], l?.schijf[p.size], nodig);
    if (!schijf) return [];
    const maand = serverPrijs(svc, p);
    return [{ plek: { ...p, ...(schijf.gb && getAdapter(p.provider)?.servers?.schijf?.kies ? { disk: schijf.gb } : {}) }, uurprijs: maand === null ? null : (maand + prijsBij(svc, p.provider, p.region) + schijf.extra) / 730 }];
  }))).flat();
  return uit.sort((a, b) => Number(a.plek.provider === hier) - Number(b.plek.provider === hier) || (a.uurprijs ?? Infinity) - (b.uurprijs ?? Infinity))[0] ?? null;
}

/** Voor twee servers, naar boven afgerond op een cent. */
export const kosten = (uur: number, uurprijs: number) => Math.ceil(100 * 2 * uur * uurprijs) / 100;
/** Hoeveel uur je er ongeveer mee bezig bent; elk begonnen uur telt. Een server haalt ruwweg 150 GB per uur op. */
const uren = (gb: number) => Math.max(2, Math.ceil(1 + gb / 150));

/** Kan er nu geoefend worden, en wat kost dat ongeveer? */
export async function kan(svc: ClusterService): Promise<Kan | { waarom: Waarom; prijs?: number }> {
  if (!heeftInhoud(svc.db!)) return { waarom: "leeg" };
  const via = opVolgorde(svc.stores.filter((s) => !s.config.eigen), svc.opslagStil); // ook een back-up: soms is er niets anders
  if (!via.length) return { waarom: "opslag" };
  const waar = await kiesPlek(svc);
  if (!waar) return { waarom: "aanbieder" };
  const bron = kiesBron(svc);
  if (!bron) return { waarom: "bewijs" };
  if (waar.uurprijs === null) return { waarom: "prijs" };
  const n = uren(schijfNu(0)), prijs = kosten(n, waar.uurprijs);
  if (prijs > grens(svc)) return { waarom: "grens", prijs };
  if (bezigMet(svc)) return { waarom: "bezig", prijs };
  return { plek: waar.plek, uurprijs: waar.uurprijs, uren: n, prijs, bron, via };
}

// ───────── Beginnen en stoppen ─────────

export const oefening = (svc: ClusterService) => lees(svc);

/**
 * In welke opslag de tijdelijke map komt: de eerste die nu echt iets aanneemt, vóórdat er een server besteld is. Van twee back-ups liefst die geen
 * oude versies bewaart, want daar is de map na afloop meteen helemaal weg. Een sleutel die niets mag wissen (console/extraopslag.ts) is de laatste keus:
 * dan blijft de map staan, zoals alles in die back-up.
 */
export async function kiesMap(svc: ClusterService, opslag: ObjectStore[], id: string): Promise<{ via: ObjectStore; blijft?: true } | null> {
  let anders: ObjectStore | undefined;
  const punten = new Map(await Promise.all(opslag.map(async (s) => [s, svc.opslagStil(s.name) ? 2 : s.purpose === "backup" && ((await s.versiebeheer?.().catch(() => true)) ?? false) ? 1 : 0] as const)));
  for (const s of [...opslag].sort((a, b) => punten.get(a)! - punten.get(b)!)) {
    const map = makeStore(tijdelijk(s, { id }));
    try { await map.put("proef", Buffer.from("eigen-cloud")); } catch (e) { console.warn(`oefening, opslag ${s.name}:`, (e as Error).message); continue; }
    try { await map.delete("proef"); return { via: s }; } catch { anders ??= s; }
  }
  return anders ? { via: anders, blijft: true } : null;
}

/** Zet een oefening klaar; de eerstvolgende ronde bestelt de server. Geeft terug waarom het niet kan. */
export async function beginOefening(svc: ClusterService, vanzelf: boolean, nu = Date.now()): Promise<Waarom | null> {
  if (lees(svc) || svc.getSetting("overstap")) return "bezig"; // één oefening tegelijk (overstap.ts)
  const k = await kan(svc);
  if ("waarom" in k) return k.waarom;
  const id = crypto.randomBytes(5).toString("hex"), map = await kiesMap(svc, k.via, id);
  if (!map) return "opslag";
  if (lees(svc) || !svc.raft.isLeader()) return "bezig"; // intussen al begonnen
  const nummer = () => `n-${crypto.randomBytes(3).toString("hex")}`;
  // De grens telt altijd, ook als alles langer duurt dan gedacht: dan stopt hij.
  const hooguit = Math.max(k.uren, Math.min(LANGST, k.uurprijs ? Math.floor(grens(svc) / (2 * k.uurprijs)) : LANGST));
  const s: Stand = { id, begin: nu, tot: nu + hooguit * UUR, uren: hooguit, fase: "eerste", sinds: nu, vanzelf, bron: k.bron.name, via: map.via.name, ...(map.blijft ? { blijft: true } : {}), plek: k.plek, uurprijs: k.uurprijs, seq: svc.storeProgress.get(k.bron.name) ?? 0,
    eerste: { id: nummer() }, tweede: { id: nummer() }, getuige: nummer(), tijden: {} };
  svc.setSettingRaw(INST, JSON.stringify(s)); svc.setSettingRaw(OOIT, k.plek.provider);
  svc.event("oefening", `De oefening begint: je cloud komt terug op een tijdelijke server in ${place(k.plek)}, uit alleen ${k.bron.name}`);
  return null;
}

/** De eigenaar stopt hem, of je cloud gaat slapen. Dat is geen uitslag; de servers gaan meteen weg. */
export function stopOefening(svc: ClusterService, nu = Date.now()): boolean {
  const s = lees(svc);
  if (!s || s.fase === "opruimen") return false;
  svc.setSettingRaw(INST, JSON.stringify({ ...s, fase: "opruimen", sinds: nu })); svc.setSettingRaw(LATER, String(nu));
  svc.event("oefening", "De oefening is gestopt. De tijdelijke servers gaan weg");
  return true;
}
/** Tot de volgende keer: stopte de eigenaar hem, dan begint hij niet meteen weer. 0 = nu; null = nooit vanzelf. */
export function volgendeKeer(svc: ClusterService): number | null { return volgendeOefening(svc, Number(svc.getSetting(LATER) || 0)); }

// ───────── De ronde ─────────

const bezig = new WeakSet<ClusterService>();
/** Om de tien seconden op de leider, naast de hoofdlus. */
export async function oefenRonde(svc: ClusterService, nu = Date.now()) {
  if (!svc.db || svc.cfg.oefening || !svc.keys.master || bezig.has(svc)) return;
  bezig.add(svc);
  try {
    const s = lees(svc);
    if (s) await stap(svc, s, nu);
    else if (resten(svc).some((r) => r.na <= nu)) await wisResten(svc, nu);
    else if (svc.cfg.providers[svc.getSetting(OOIT) ?? ""] && svc.due("oefenresten", 6 * UUR)) await wis(svc, svc.getSetting(OOIT)!); // blijft er na een storing toch iets staan, dan verdwijnt het hier
  } finally { bezig.delete(svc); }
}

interface Rest { via: string; id: string; na: number; /** Na dit moment proberen we het niet meer: dan mag je cloud hier niets wissen. Beheer ruimt het op (console/backupsuitdunnen.ts). */ tot?: number }
const resten = (svc: ClusterService): Rest[] => { try { return JSON.parse(svc.getSetting(REST) || "[]") as Rest[]; } catch { return []; } };
/** De tijdelijke map in deze opslag is net leeggemaakt: kijk later of er nog oude versies van zijn. */
export function onthoudRest(svc: ClusterService, via: ObjectStore, id: string, tot?: number) { if (via.wisVersies) svc.setSettingRaw(REST, JSON.stringify([...resten(svc), { via: via.name, id, na: 0, ...(tot ? { tot } : {}) }])); }
/** Een opslag die oude versies bewaart, houdt de tijdelijke map na het wissen nog vast, en een back-up doet dat op slot. Elke week kijken we of het weg mag. */
async function wisResten(svc: ClusterService, nu: number) {
  const klaar = new Set<string>(), nog = resten(svc).filter((r) => r.na <= nu);
  for (const r of nog) {
    const s = svc.stores.find((x) => x.name === r.via);
    if (!s?.wisVersies || (r.tot && nu > r.tot) || await s.wisVersies(`oefening/${r.id}/`).catch((e) => { console.error("oefening, oude versies:", (e as Error).message); return false; })) klaar.add(r.id);
  }
  svc.setSettingRaw(REST, JSON.stringify(resten(svc).filter((r) => !klaar.has(r.id)).map((r) => (nog.some((n) => n.id === r.id) ? { ...r, na: nu + 7 * DAG } : r))));
}

/** Haalt alle tijdelijke servers van deze groep weg. true = de aanbieder zegt dat er geen een meer is. */
export async function wis(svc: ClusterService, aanbieder: string, bekend: string[] = [], van = groep(svc)): Promise<boolean> {
  const p = svc.provider(aanbieder);
  for (const id of bekend) await p.destroy(id); // een lijst kan even achterlopen
  const er = await p.list(van);
  for (const x of er) await p.destroy(x.serverId);
  return !er.length;
}

class Mis extends Error { constructor(readonly waar: Waar, tekst: string) { super(tekst); } }

async function stap(svc: ClusterService, s: Stand, nu: number) {
  const bewaar = (w: Partial<Stand> = {}) => { Object.assign(s, w); if (lees(svc)?.id === s.id && (s.fase === "opruimen" || lees(svc)!.fase !== "opruimen")) svc.setSettingRaw(INST, JSON.stringify(s)); };
  const naar = (fase: Fase, w: Partial<Stand> = {}) => bewaar({ ...w, fase, sinds: Date.now(), gedaan: undefined, van: undefined, stap: undefined });
  if (s.fase === "opruimen") return ruimOp(svc, s, nu);
  try {
    if (nu > s.tot) throw new Mis("tijd", `de oefening duurde langer dan ${s.uren} uur`);
    const via = svc.stores.find((x) => x.name === s.via), bron = svc.stores.find((x) => x.name === s.bron);
    if (!via || !bron) throw new Mis("server", "de opslagplaats is intussen losgekoppeld");
    await STAPPEN[s.fase](svc, s, { map: makeStore(tijdelijk(via, s)), via, bron, bewaar, naar });
  } catch (e) {
    if (isNotLeader(e) || !svc.raft.isLeader()) return; // de volgende leider gaat verder
    if (!(e instanceof Mis)) { console.error("oefening:", (e as Error).message); return; } // even geen antwoord: de volgende ronde weer
    uitslag(svc, s, e);
  }
}

/** Een eigen map in een van je opslagplaatsen, met dezelfde regels als die opslag. */
export const tijdelijk = (via: ObjectStore, s: Pick<Stand, "id">) => ({ ...via.config, name: "oefening", ...(via.config.type === "fs" ? { dir: `${via.config.dir}/oefening/${s.id}` } : { prefix: `${via.config.prefix ? `${via.config.prefix.replace(/\/$/, "")}/` : ""}oefening/${s.id}` }) });
interface Werk { map: ObjectStore; via: ObjectStore; bron: ObjectStore; bewaar: (w?: Partial<Stand>) => void; naar: (fase: Fase, w?: Partial<Stand>) => void }

/** Bestelt een server. Werd dat de vorige keer onderbroken, dan weten we niet of hij er is; opruimen vindt hem op naam. */
async function bestel(svc: ClusterService, s: Stand, wie: "eerste" | "tweede", { map, via, bewaar }: Werk) {
  const x = s[wie];
  if (x.besteld) throw new Mis("server", "het bestellen van een server werd onderbroken");
  x.besteld = Date.now(); bewaar();
  const p = svc.provider(s.plek.provider);
  let info: ServerInfo;
  try {
    info = await p.create({ cluster: groep(svc), nodeId: x.id, kind: "data", region: s.plek.region, size: s.plek.size, ...(s.plek.disk ? { disk: s.plek.disk } : {}),
      userData: userData(svc.cfg, { nodeId: x.id, kind: "data", bootstrapUrl: map.presignGet(`start/${x.id}.enc`, 7200), joinToken: geheim(svc, s, x.id), ...(await imageSource(svc, via, x.id, map)), oefening: { uren: s.uren + 1 } }) });
  } catch (e) { throw new Mis("server", `de aanbieder maakte geen server: ${(e as Error).message.slice(0, 200)}`); }
  Object.assign(x, { serverId: info.serverId, clusterUrl: info.clusterUrl ?? `http://${info.ipv4}:${svc.cfg.clusterPort}` });
  bewaar();
  void zetDicht(p, info.serverId, svc.cfg.clusterPort, () => { const er = lees(svc); return er?.id === s.id && er.fase !== "opruimen" && svc.raft.isLeader(); });
}

/** Wat een tijdelijke server krijgt: het gewone programma, een eigen naam en sleutel, en niets waarmee hij bij je echte servers of adres kan. */
function configuratie(svc: ClusterService, s: Stand, wie: "eerste" | "tweede", map: ObjectStore, oefen: Oefening): ClusterConfig {
  const ik = s[wie], lid = (x: Server) => ({ id: x.id, kind: "data" as const, clusterUrl: x.clusterUrl!, voter: true });
  return {
    cluster: groep(svc), nodeId: ik.id, kind: "data", masterKey: geheim(svc, s, "sleutel"), clusterPort: svc.cfg.clusterPort, advertise: { clusterUrl: ik.clusterUrl! }, seeds: [lid(s.eerste)], bootstrapLeader: wie === "eerste",
    ...(wie === "tweede" ? { joinToken: geheim(svc, s, ik.id) } : {}), stores: [map.config], providers: {}, dns: [], image: {}, appEnv: {}, oefening: oefen,
    policy: { ...DEFAULT_POLICY, autoHeal: false, segmentEverySec: snel() ? 1 : DEFAULT_POLICY.segmentEverySec },
  };
}
async function zetKlaar(svc: ClusterService, s: Stand, wie: "eerste" | "tweede", oefen: Oefening, { map, bewaar }: Werk) {
  if (s[wie].klaargezet) return;
  await map.put(`start/${s[wie].id}.enc`, sealJson(svc.bootstrapKey(geheim(svc, s, s[wie].id)), configuratie(svc, s, wie, map, oefen), "bootstrap"));
  s[wie].klaargezet = true; bewaar();
}

/** Het laatste levensteken per server, op onze eigen klok. Een nieuwe leider begint opnieuw te tellen. */
const gehoord = new Map<string, { at: number; nu: number; bewaard: number }>();
/** Wat een server het laatst liet weten. Zwijgt hij te lang, of ging er iets mis, dan is de oefening voorbij. */
async function hoor(svc: ClusterService, s: Stand, wie: "eerste" | "tweede", w: Werk): Promise<Melding | null> {
  const x = s[wie], vak = wie === "eerste" ? "eerste" : "reserve", b = await w.map.getBuffer(VAK[vak]), m = b && pakUit<Melding>(geheim(svc, s, "sleutel"), vak, b), nu = Date.now();
  if (!m) { if (nu - x.besteld! > EERSTE_TEKEN()) throw new Mis(wie === "eerste" ? "server" : "reserve", "de tijdelijke server kwam niet op gang"); return null; }
  const g = gehoord.get(x.id) ?? { at: 0, nu, bewaard: 0 }; gehoord.set(x.id, g);
  if (m.at !== g.at) Object.assign(g, { at: m.at, nu });
  if (nu - g.nu > STIL()) throw new Mis(wie === "eerste" ? "server" : s.fase === "uitval" ? "overname" : "reserve", "de tijdelijke server liet niets meer horen");
  if (!x.leeft) { x.leeft = nu; w.bewaar(); await w.map.delete(`start/${x.id}.enc`).catch(() => { /* gaat straks met de rest weg */ }); }
  if (m.stap === "mis") {
    if (wie === "eerste") s.terug = m;
    throw new Mis(m.bij === "database" || m.bij === "bestanden" || m.bij === "starten" ? m.bij : wie === "eerste" ? "server" : m.bij === "aansluiten" ? "reserve" : "overname", m.fout ?? "onbekend");
  }
  // Niet elke ronde een regel in de database: alleen bij een nieuwe stap, en anders eens per minuut. Terwijl de reserve inhaalt gaat het om de reserve.
  if (!(wie === "eerste" && s.fase === "bij") && (m.stap !== s.stap || nu - g.bewaard > (snel() ? 1000 : MIN))) { g.bewaard = nu; w.bewaar({ stap: m.stap, gedaan: m.gedaan, van: m.van }); }
  return m;
}

const STAPPEN: Record<Exclude<Fase, "opruimen">, (svc: ClusterService, s: Stand, w: Werk) => Promise<void>> = {
  async eerste(svc, s, w) { await bestel(svc, s, "eerste", w); w.naar("terug"); },
  async terug(svc, s, w) {
    await zetKlaar(svc, s, "eerste", { rol: "eerste", haal: { bron: w.bron.config, dbKey: svc.keys.db!.toString("hex"), blobKey: svc.keys.blobs!.toString("hex") } }, w);
    const m = await hoor(svc, s, "eerste", w);
    if (m?.stap !== "klaar") return;
    if ((m.seq ?? 0) < s.seq) { s.terug = m; throw new Mis("achter", "de laatste wijzigingen ontbraken in deze back-up"); }
    const na = m.blobs?.mis?.length ? await kijkNa(svc, w.bron, m.blobs.mis) : undefined;
    w.naar("tweede", { terug: m, na, tijden: { ...s.tijden, server: s.eerste.leeft! - s.eerste.besteld!, terug: Date.now() - s.begin } });
  },
  async tweede(svc, s, w) { await bestel(svc, s, "tweede", w); w.naar("bij"); },
  async bij(svc, s, w) {
    const { tweede, getuige } = s, opslag = kanBijOefening(svc, w.via) ? { opslag: true as const } : {};
    if (!tweede.klaargezet) await w.map.put(VAK.leden, verpak(geheim(svc, s, "sleutel"), "leden", [
      { id: tweede.id, kind: "data", clusterUrl: tweede.clusterUrl!, hash: hash(geheim(svc, s, tweede.id)), ...opslag },
      { id: getuige, kind: "witness", clusterUrl: `${tweede.clusterUrl}/getuige`, hash: hash(geheim(svc, s, getuige)) }] satisfies Lid[]));
    await zetKlaar(svc, s, "tweede", { rol: "reserve", ...opslag, getuige: { id: getuige, token: geheim(svc, s, getuige) } }, w);
    const m = await hoor(svc, s, "tweede", w);
    if (m?.stap === "bij") return w.naar("uitval", { ...(m.scheids ? { scheids: m.scheids } : {}), tijden: { ...s.tijden, reserve: Date.now() - tweede.besteld! } });
    await hoor(svc, s, "eerste", w); // die moet intussen blijven werken
  },
  async uitval(svc, s, w) {
    if (!s.eerste.weg) { await svc.provider(s.plek.provider).destroy(s.eerste.serverId!); s.eerste.weg = Date.now(); w.bewaar(); return; }
    if (s.tel === undefined) { const b = await w.map.getBuffer(VAK.eerste); w.bewaar({ tel: (b && pakUit<Melding>(geheim(svc, s, "sleutel"), "eerste", b).tel) ?? 0 }); }
    const m = await hoor(svc, s, "tweede", w);
    if (m?.stap !== "overgenomen") { if (Date.now() - s.eerste.weg > (snel() ? 2 : 15) * MIN) throw new Mis("overname", "de reserve nam het niet over"); return; }
    if ((m.tel ?? 0) < s.tel!) throw new Mis("overname", `de reserve miste ${s.tel! - (m.tel ?? 0)} bevestigde wijzigingen`);
    const b = s.terug?.blobs;
    uitslag(svc, s, b && b.missing + b.damaged ? new Mis("bestanden", misZin(b)) : null, m);
  },
};
/** Schrijft op wat eruit kwam, en begint in dezelfde wijziging met opruimen: zo komt er nooit een uitslag twee keer in, en blijft er nooit een server staan. */
function uitslag(svc: ClusterService, s: Stand, fout: Mis | null, eind?: Melding, nu = Date.now()) {
  const t = s.terug, bron = svc.stores.find((x) => x.name === s.bron), tel = Math.round((eind?.stil ?? 0) / 1000);
  const rij = { store: s.bron, ...(bron ? { kenmerk: kenmerk(bron.config) } : {}), ok: !fout, stand: fout ? "mis" : "goed", oefening: true, ...(fout ? { stap: fout.waar } : {}), detail: fout?.message ?? "", durationMs: nu - s.begin, seq: t?.seq, lastTs: t?.lastTs ?? null,
    ...(t?.blobs ? { blobs: t.blobs } : {}), ...(s.na ? { nagekeken: s.na } : {}), ...(t?.inhoud ? { inhoud: t.inhoud } : {}), toen: toen(svc), plek: place(s.plek), kosten: kosten(Math.ceil((nu - s.begin) / UUR), s.uurprijs),
    ...(eind && s.scheids ? { scheids: s.scheids } : {}), tijden: { ...s.tijden, ...(t?.duur ?? {}), ...(eind?.stil ? { stil: eind.stil } : {}) } };
  svc.db!.transaction(() => {
    noteerTijdelijk(svc, { at: nu, aanbieder: s.plek.provider, wat: "oefening", bedrag: rij.kosten ?? 0 });
    if (bron && t?.blobs) telGelezen(svc, bron.config, t.blobs.bytes, s.plek, nu);
    svc.event(SOORT.ramp, fout ? eind ? `De oefening zonder je servers mislukte: ${fout.message}. De rest lukte wel: alles opende, en de reserve nam het over` : `De oefening zonder je servers mislukte: ${fout.message}` : s.scheids === "opslag" ? `De oefening zonder je servers is gelukt: alles kwam terug uit ${s.bron}, en de reserve nam het na ${tel} seconden over. Je opslag besliste mee, dus daar was geen derde server voor nodig` : `De oefening zonder je servers is gelukt: alles kwam terug uit ${s.bron}, en de reserve nam het na ${tel} seconden over`, fout ? "error" : "info", [rij]);
    svc.setSettingRaw(INST, JSON.stringify({ ...s, fase: "opruimen", sinds: nu }));
  })();
}

async function ruimOp(svc: ClusterService, s: Stand, nu: number) {
  try {
    // Een bestelling die nog liep toen de leiding wisselde, kan later alsnog een server worden: dan een tijd blijven kijken.
    const open = [s.eerste, s.tweede].some((x) => x.besteld && !x.serverId && nu - x.besteld < 15 * MIN);
    const los = !svc.cfg.providers[s.plek.provider]; // de aanbieder is intussen losgekoppeld: dan kan je cloud er niet meer bij
    if (!los && (!(await wis(svc, s.plek.provider, [s.eerste, s.tweede].flatMap((x) => (x.serverId && !x.weg ? [x.serverId] : [])))) || open)) return;
    const via = svc.stores.find((x) => x.name === s.via);
    if (via && !s.blijft) { const map = makeStore(tijdelijk(via, s)); for (const o of await map.list("")) await map.delete(o.key); }
    svc.setSettingRaw(INST, "");
    if (via && !s.blijft) onthoudRest(svc, via, s.id);
    if (los) svc.event("oefening", `De aanbieder in ${place(s.plek)} is losgekoppeld terwijl er een oefening liep. Kijk daar of er nog een tijdelijke server staat, want dan kost hij geld`, "error");
    else svc.event("oefening", s.blijft ? `De tijdelijke servers van de oefening zijn weg. De versleutelde bestanden ervan blijven in ${s.via} staan, want daar mag je cloud niets wissen` : "De tijdelijke servers van de oefening zijn weg");
  } catch (e) {
    if (isNotLeader(e)) return;
    console.error("oefening opruimen:", (e as Error).message);
    if (nu - s.sinds < 30 * MIN || nu - (s.gemeld ?? 0) < DAG) return;
    svc.setSettingRaw(INST, JSON.stringify({ ...s, gemeld: nu }));
    svc.event("oefening", `Een tijdelijke server van de oefening in ${place(s.plek)} is nog niet weg. Je cloud blijft het proberen. Kijk bij je aanbieder of hij er nog staat, want dan kost hij geld`, "error");
  }
}
