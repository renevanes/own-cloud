/**
 * Het profiel van je cloud (web/features/profiel.js): wat de eigenaar belangrijk vindt, het advies dat daaruit volgt
 * (afweging.ts), en dat advies uitvoeren, met een druk op de knop of vanzelf.
 *
 * Zonder gekozen profiel gebeurt hier niets. Uitvoeren gaat altijd in deze volgorde, en elke stap staat in de gerepliceerde
 * instellingen, zodat een andere leider verdergaat waar het gebleven was:
 *   bij     nieuwe servers maken; het beleid van het cluster blijft zoals het was. Mislukt er een, dan gaan de nieuwe weer weg.
 *   kijk    het nieuwe beleid geldt. Vóór er een dataserver weggaat: de nieuwe hebben alles, elke opslagplaats is bij, een
 *           hersteltest vanaf de opslag is geslaagd, en iedereen heeft het nieuwe adres kunnen ophalen.
 *   weg     oude servers één voor één weghalen; de leider als laatste (die draagt eerst de leiding over).
 * Opslag en back-ups verhuizen nooit. Wat wel meteen met het profiel meegaat, is hoe snel bestanden die je niet opent goedkoper
 * bewaard worden (lagen.ts en verdelen.ts).
 *
 * Instellingen: plaats_voorkeur, plaats_werk (lopend of laatste), plaats_vooraf (aangekondigd), plaats_gemeld, plaats_niet,
 * plaats_basis (geheugen van vóór een keuze voor een snellere server).
 */
import fs from "node:fs";
import os from "node:os";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { config } from "../config.js";
import { totaalBudget } from "../kosten.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { OWNER_ID } from "../users.js";
import { getAdapter } from "./adapters.js";
import type { ServersCapability, SizeOption } from "./adapters/types.js";
import { BACKUP, KRACHT, PROFIELEN, RUIMTE, RUSTDAGEN, TREDEN, kenmerk, weeg, type Kandidaat, type Plan, type PlanServer, type Soort, type Staat, type Voorkeur } from "./afweging.js";
import type { Policy } from "./config.js";
import { gevolgen, inHetKort, type Regels } from "./gevolgen.js";
import { euro, serverPrice, storeOfferId } from "./costs.js";
import { createJob } from "./jobs.js";
import { aanbieder } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { fetchNodeInfo, maat, nodeInfos, type Maat } from "./updates.js";

registreerSoort({ id: "cloud.plaats", onderdeel: "cloud", naam: "Advies over waar je cloud draait", uitleg: "Er is een betere plek voor je servers, of je cloud gaat verhuizen of is verhuisd.", eigenaar: true });

const snel = () => process.env.CLUSTER_FAST === "1";
const LEVEND = "status IN ('provisioning','syncing','ready')";
const UUR = 3600e3, DAG = 24 * UUR;
/** Zo lang van tevoren zegt je cloud wat hij vanzelf gaat doen. */
const VOORAF = DAG;
/** Zo lang wachten na de nieuwe adressen: ruim langer dan een adres bewaard mag worden (ttl 300). */
const ADRES_MS = () => (snel() ? 2000 : 30 * 60_000);
/** Lukt het nakijken niet binnen deze tijd, dan gaat alles terug: dubbele servers kosten dubbel. */
const KIJK_MAX = DAG;
export const TERUG_DAGEN = 30;

/**
 * Wat een server kost bovenop de prijs van het formaat, in euro per maand: vast adres en schijf van 25 GB. Alleen waar de aanbieder
 * dat apart rekent en de adapter het niet al meetelt. Nagekeken 24-12-2026: Scaleway € 0,004 per uur voor het adres en
 * € 0,000118 per GB per uur; Hetzner € 0,50; OVHcloud € 0,0027 per uur voor het adres.
 */
const ERBIJ: Record<string, number> = { scaleway: 0.004 * 730 + 25 * 0.000118 * 730, hetzner: 0.5, ovh: 0.0027 * 730 };

type Fase = "bij" | "kijk" | "weg" | "klaar" | "mislukt" | "gestopt";
interface Werk {
  fase: Fase; begonnen: number; sinds: number; vanzelf: boolean;
  /** Waar het heen gaat, waar het vandaan komt en wat daarvan weggaat. */
  servers: PlanServer[]; vorige: PlanServer[]; weg: string[];
  spawn: string[]; drill?: string; remove?: string[];
  /** Het beleid en de voorkeur van ervoor, om terug te kunnen. */
  beleid: string | null; voorkeur: Voorkeur | null;
  bedrag: number; fout?: string;
}
const BEZIG: Fase[] = ["bij", "kijk", "weg"];

function lees<T>(svc: ClusterService, key: string): T | null {
  try { return JSON.parse(svc.getSetting(key) || "null") as T | null; } catch { return null; }
}
const zet = (svc: ClusterService, key: string, v: unknown) => svc.setSettingRaw(key, v === null ? "" : JSON.stringify(v));
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/**
 * Een keuze van vóór de treden `opslag`, `kracht` en `ruimte` telt als: alles direct bij de hand, en een gewone server. Een profiel dat
 * niet meer bestaat (Behoudend) heet voortaan zoals de aanrader; de treden blijven wat ze waren, dus er verandert niets aan je cloud.
 */
const bestaand = (id: string) => (PROFIELEN.find((p) => p.id === id) ?? PROFIELEN.find((p) => p.aanrader)!).id;
export const voorkeur = (svc: ClusterService) => { const v = lees<Voorkeur>(svc, "plaats_voorkeur"); return v && { ...v, profiel: bestaand(v.profiel), opslag: v.opslag ?? 0, kracht: v.kracht ?? 0, ruimte: v.ruimte ?? 0 }; };
export const werk = (svc: ClusterService) => lees<Werk>(svc, "plaats_werk");
const bezig = (svc: ClusterService) => { const w = werk(svc); return w && BEZIG.includes(w.fase) ? w : null; };

// ───────── Wat er te kiezen is ─────────

/** Het oordeel over een aanbieder staat in het gedeelde bestand van de schermen; dat draait ook hier. */
let oordelen: Promise<(id: string) => string> | null = null;
const oordeel = () => (oordelen ??= import(new URL("../../web/shared/soevereiniteit.js", import.meta.url).href)
  .then((m) => (id: string) => (getAdapter(id)?.testOnly ? "europees" : m.AANBIEDERS[id] ? m.klasse(m.AANBIEDERS[id]) as string : "onbekend")));

const prijzen = new Map<string, { at: number; sizes: SizeOption[]; schijf: Record<string, number> }>();
/** Alleen voor tests. */
export const vergeetPrijzen = () => prijzen.clear();

async function formaten(provider: string, velden: Record<string, string>, region: string, maxOud: number) {
  const key = `${provider}/${region}`, oud = prijzen.get(key);
  if (oud && Date.now() - oud.at < maxOud) return oud;
  const s = getAdapter(provider)!.servers!;
  const [sizes, schijf] = await Promise.all([s.fetchSizes(velden, region).catch(() => null), s.schijf?.inbegrepen?.(velden, region).catch(() => null)]);
  if (!sizes) return null;
  const nieuw = { at: Date.now(), sizes, schijf: schijf ?? {} };
  prijzen.set(key, nieuw);
  return nieuw;
}

/** Geheugen dat een server minstens nodig heeft. Een server van 2 GB meldt er zelf iets minder. */
const ramNu = () => Math.max(2, Math.round((os.totalmem() / 2 ** 30) * 1.05 * 2) / 2 - 0.5);
/** Ruimte (GB) die alles op deze server nodig heeft, met een kwart over. Past het in de standaardschijf, dan telt het niet. */
const STANDAARD = 25;
function schijfNu() {
  try { const s = fs.statfsSync(config.dataDir), gb = Math.ceil(((s.blocks - s.bfree) * s.bsize * 1.25) / 1e9); return gb > STANDAARD ? gb : 0; } catch { return 0; }
}
/** De schijf die dit formaat krijgt en wat hij extra kost. undefined = onbekend; null = zo groot kan hier niet. */
export function schijfBij(s: ServersCapability["schijf"], velden: Record<string, string>, inbegrepen: number | undefined, nodig: number): { gb?: number; extra: number } | null {
  const gewoon = Number(velden.disk ?? velden.diskGb) || STANDAARD;
  if (s?.kies) {
    const gb = Math.max(gewoon, nodig);
    if (s.prijsGb) return { gb, extra: Math.max(0, gb - STANDAARD) * s.prijsGb };
    return gb <= Math.max(gewoon, inbegrepen ?? 0) ? { gb, extra: 0 } : null;
  }
  if (inbegrepen === undefined) return { extra: 0 };
  return inbegrepen >= nodig ? { gb: inbegrepen, extra: 0 } : null;
}

/** Alle plekken waar je cloud met zijn eigen sleutels een server kan maken, met prijs. */
async function kandidaten(svc: ClusterService, maxOud: number) {
  const klasse = await oordeel(), uit: Kandidaat[] = [], stil: string[] = [];
  // Nooit kleiner dan de server die er nu staat: daar past alles in. Behalve als hij groter werd door een keuze voor snelheid.
  const nodig = snel() ? 0.5 : Math.min(ramNu(), Number(svc.getSetting("plaats_basis")) || Infinity), vol = snel() ? 0 : schijfNu();
  await Promise.all(Object.entries(svc.cfg.providers).map(async ([id, velden]) => {
    const a = getAdapter(id);
    if (!a?.servers || velden.api) return;
    let gelukt = false;
    await Promise.all(a.servers.regions.map(async (r) => {
      const f = await formaten(id, velden, r.id, maxOud);
      if (!f) return;
      const gehad = new Set<string>();
      // Per trede van snelheid en ruimte het goedkoopste formaat; de afweging kiest daaruit wat bij de voorkeur past.
      const zoek = (kind: Soort, ram: number, cpus: number, gb: number) => {
        const [s] = f.sizes.filter((x) => x.monthly !== null && x.ramGb >= ram && x.cpus >= cpus)
          .flatMap((x) => { const schijf = schijfBij(a.servers!.schijf, velden, f.schijf[x.size], gb); return schijf ? [{ ...x, gb: schijf.gb, prijs: x.monthly! + schijf.extra }] : []; }).sort((x, y) => x.prijs - y.prijs);
        if (!s) return;
        gelukt = true;
        const sleutel = `${kind}/${s.size}/${s.gb}`;
        if (gehad.has(sleutel)) return;
        gehad.add(sleutel);
        uit.push({ kind, provider: id, naam: a.name, region: r.id, stad: r.city, country: r.country, size: s.size, bedrag: s.prijs + (ERBIJ[id] ?? 0), oordeel: klasse(id), cpus: s.cpus, ram: s.ramGb, schijf: s.gb });
      };
      for (const k of KRACHT) for (const gb of RUIMTE) zoek("data", Math.max(nodig, k.ram), k.cpus, Math.max(vol, gb));
      zoek("witness", 0.5, 0, 0);
    }));
    if (!gelukt) stil.push(a.name);
  }));
  // Altijd dezelfde volgorde, anders wisselt bij gelijke prijs het advies.
  return { lijst: uit.sort((a, b) => a.bedrag - b.bedrag || `${a.provider}/${a.region}`.localeCompare(`${b.provider}/${b.region}`)), stil };
}

async function staat(svc: ClusterService): Promise<Staat[]> {
  const infos = nodeInfos(svc);
  const klasse = await oordeel(), vast = lees<Record<string, number>>(svc, "cost_servers") ?? {};
  return svc.nodes(LEVEND).map((n) => {
    const a = getAdapter(n.provider), r = a?.servers?.regions.find((x) => x.id === n.region);
    const live = Object.fromEntries((prijzen.get(`${n.provider}/${n.region}`)?.sizes ?? []).filter((s) => s.monthly !== null).map((s) => [`${n.provider}/${n.region}/${s.size}`, s.monthly!]));
    const p = n.provider === "manual" ? 0 : serverPrice({ ...vast, ...live }, n);
    const m: Partial<Maat> = n.id === svc.self.id ? maat() : infos[n.id]?.maat ?? {}, gb = a?.servers?.schijf?.prijsGb;
    const extra = gb && m.schijf ? Math.max(0, m.schijf * 1.04 - STANDAARD - 5) * gb : 0; // hij meet zelf iets minder dan er betaald wordt
    return { kind: n.kind, nodeId: n.id, provider: n.provider, naam: n.provider === "manual" ? "Eigen server" : a?.name ?? n.provider, region: n.region ?? "", stad: r?.city ?? "", country: r?.country ?? n.country ?? "",
      size: n.size ?? "", bedrag: p === null ? null : p + (n.provider === "manual" ? 0 : (ERBIJ[n.provider] ?? 0) + extra), ...m,
      oordeel: n.provider === "manual" ? "eigen" : klasse(n.provider), vast: n.provider === "manual" || !n.server_id || !svc.cfg.providers[n.provider] };
  });
}

interface Beeld { lijst: Kandidaat[]; stil: string[]; staat: Staat[]; opslag: number; opslagBekend: boolean }
async function beeld(svc: ClusterService, maxOud: number): Promise<Beeld> {
  const { lijst, stil } = await kandidaten(svc, maxOud);
  const kosten = await svc.kostenStand(false).catch(() => null);
  return { lijst, stil, staat: await staat(svc), opslag: (kosten?.providers ?? []).reduce((a, p) => a + (p.storage ?? 0), 0), opslagBekend: !!kosten && kosten.providers.every((p) => p.storage !== null) };
}

const adresVanzelf = (svc: ClusterService) => svc.cfg.dns.length > 0;
export const HAND = "Je cloud kan je adres niet zelf bijwerken. Een server met je gegevens weghalen kan pas als dat wel kan, anders is je cloud niet te vinden.";
const raaktAdres = (p: Pick<Plan, "weg">) => p.weg.some((s) => s.kind === "data");

async function maakPlan(svc: ClusterService, v: Voorkeur, b: Beeld): Promise<Plan | null> {
  const p = weeg(v, b.lijst, b.staat, b.opslag);
  if (!p) return null;
  const klasse = await oordeel(), ids = Object.keys(ERBIJ).concat("upcloud", "exoscale", "aws", "azure", "google");
  const bij = svc.cfg.stores.map((s) => storeOfferId(s.name, ids));
  if (v.uitval >= 3 && bij.length && new Set(bij).size < 2) p.letOp.push("Al je opslag staat bij één bedrijf. Zet er in Beheer een kopie bij een ander bedrijf bij.");
  if (v.eigendom && bij.some((id) => id && ["niet", ...(v.eigendom === 2 ? ["kanttekening", "deels"] : [])].includes(klasse(id)))) p.letOp.push("Je opslag staat bij een bedrijf dat niet bij je keuze past. Opslag verplaatst je cloud nooit zelf. Dat doe je in Beheer.");
  if (v.max !== null && !b.opslagBekend) p.letOp.push("De kosten van je opslag zijn nog niet bekend. Die tellen niet mee.");
  if (b.stil.length) p.letOp.push(`Van ${b.stil.join(" en ")} zijn de prijzen nu niet bekend.`);
  if (!adresVanzelf(svc)) {
    if (raaktAdres(p)) { p.letOp.push(HAND); p.vanzelf ??= HAND; }
    else if (p.erbij.some((s) => s.kind === "data")) p.letOp.push("Zet het adres van de nieuwe reserve er daarna zelf bij in je DNS. Zonder dat adres kan hij het niet overnemen.");
  }
  return p;
}

/** De regels onder een voorkeur; zonder voorkeur wat er nu geldt. */
function regels(svc: ClusterService, v: Voorkeur | null): Regels {
  const pol = svc.policy(), ids = Object.keys(ERBIJ).concat("upcloud", "exoscale", "aws", "azure", "google");
  const bedrijf = (naam: string, i: number) => { const id = aanbieder(svc.cfg.stores[i]) ?? storeOfferId(naam, ids); return id ? getAdapter(id)?.name ?? id : naam; };
  return { ...(v ? BACKUP[v.backup] : { snapshotEveryHours: pol.snapshotEveryHours, drillEveryDays: pol.drillEveryDays }), retentionDays: pol.retentionDays,
    opslag: v ? v.opslag : voorkeur(svc)?.opslag ?? 0, kopieen: svc.cfg.stores.map((s, i) => bedrijf(s.name, i)) };
}

// ───────── Uitvoeren ─────────

function magBeginnen(svc: ClusterService) {
  if (!svc.raft.isLeader() || !svc.db) throw fout(409, "Even geduld: het cluster wisselt van leider");
  if (svc.getSetting("cluster_mode") === "sleeping") throw fout(409, "Je cloud slaapt. Maak hem eerst wakker.");
  if (bezig(svc)) throw fout(409, "Je cloud is al aan het verhuizen.");
  if (svc.db.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) throw fout(409, "Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.");
}

/** Alleen bij een aanbieder waar je de schijf zelf kiest, en voor een server met je gegevens. Een server die er al staat meet iets minder. */
const schijfKeuze = (s: PlanServer) => (s.kind === "data" && s.schijf && getAdapter(s.provider)?.servers?.schijf?.kies ? { disk: s.nodeId ? Math.ceil((s.schijf * 1.04) / 5) * 5 : s.schijf } : {});

/** Het beleid waar zelfherstel zich aan houdt: precies deze servers. */
function zetBeleid(svc: ClusterService, servers: PlanServer[]) {
  const tel = (k: Soort) => servers.filter((s) => s.kind === k).length;
  const placement: Policy["placement"] = servers.filter((s) => svc.cfg.providers[s.provider] && s.region && s.size).map((s) => ({ provider: s.provider, region: s.region, size: s.size, country: s.country, kind: s.kind, ...schijfKeuze(s) }));
  const nu = lees<Partial<Policy>>(svc, "cluster_policy") ?? {};
  zet(svc, "cluster_policy", { ...nu, minDataNodes: tel("data"), witnesses: tel("witness"), autoHeal: true, ...(placement.length ? { placement } : {}) });
}

function begin(svc: ClusterService, plan: Pick<Plan, "servers" | "erbij" | "weg" | "bedrag">, nu: Staat[], vanzelf: boolean, vorigeKeuze: Voorkeur | null) {
  magBeginnen(svc);
  if (raaktAdres(plan) && !adresVanzelf(svc)) throw fout(409, HAND);
  for (const s of plan.erbij) if (!svc.cfg.providers[s.provider]) throw fout(409, `Je cloud heeft geen sleutel van ${s.naam} meer. Vul hem in bij Mijn clouds.`);
  svc.db!.transaction(() => {
    const spawn = plan.erbij.map((s) => createJob(svc, "spawn", { kind: s.kind, provider: s.provider, region: s.region, size: s.size, country: s.country, ...schijfKeuze(s) }));
    const w: Werk = { fase: "bij", begonnen: Date.now(), sinds: Date.now(), vanzelf, servers: plan.servers, vorige: nu.map(({ vast: _v, oordeel: _o, ...s }) => s), weg: plan.weg.map((s) => s.nodeId!), spawn, beleid: svc.getSetting("cluster_policy") ?? null, voorkeur: vorigeKeuze, bedrag: plan.bedrag };
    zet(svc, "plaats_werk", w);
    zet(svc, "plaats_vooraf", null);
  })();
  svc.event("plaats", vanzelf ? "Je cloud past zich vanzelf aan je profiel aan" : "Je cloud wordt aangepast aan je profiel");
}

const taak = (svc: ClusterService, id: string) => svc.db!.prepare("SELECT status, state, error FROM cluster_jobs WHERE id = ?").get(id) as { status: string; state: string; error: string | null } | undefined;
const nodeVan = (svc: ClusterService, id: string) => { try { return JSON.parse(taak(svc, id)?.state ?? "{}").nodeId as string | undefined; } catch { return undefined; } };

const bericht = (titel: string, tekst: string, sleutel: string) => { meld(OWNER_ID, "cloud.plaats", { eigen: true, titel, tekst, link: "instellingen/profiel", sleutel: `plaats:${sleutel}` }); };

/** Terug naar hoe het was: het oude beleid geldt weer en wat er nieuw bij kwam gaat weg. Kan zolang er nog niets is weggehaald. */
function terugdraaien(svc: ClusterService, w: Werk, fase: "mislukt" | "gestopt", reden: string) {
  svc.db!.transaction(() => {
    svc.setSettingRaw("cluster_policy", w.beleid ?? "{}");
    for (const id of w.spawn) {
      const j = taak(svc, id), n = nodeVan(svc, id);
      if (j && ["pending", "running"].includes(j.status)) svc.db!.prepare("UPDATE cluster_jobs SET status = 'failed', error = 'gestopt', updated = ? WHERE id = ?").run(Date.now(), id);
      if (n && svc.nodes(LEVEND).some((x) => x.id === n)) createJob(svc, "remove", { nodeId: n });
    }
    zet(svc, "plaats_werk", { ...w, fase, sinds: Date.now(), fout: reden });
    // Niet morgen vanzelf nog eens hetzelfde proberen.
    zet(svc, "plaats_niet", { wat: kenmerk({ erbij: w.servers.filter((s) => !s.nodeId), weg: w.weg.map((nodeId) => ({ nodeId }) as PlanServer) }), tot: Date.now() + 7 * DAG });
  })();
  svc.event("plaats", `Aanpassen gestopt: ${reden}`, "warn");
}

/** Waarom er nog geen dataserver weg mag, of null als alles veilig staat. */
async function wachtOp(svc: ClusterService, w: Werk): Promise<string | null> {
  const blijft = svc.nodes(LEVEND).filter((n) => n.kind === "data" && !w.weg.includes(n.id));
  if (!blijft.length || blijft.some((n) => n.status !== "ready")) return "De nieuwe server is nog niet klaar.";
  const herstel = svc.recoveryInfo();
  if (!herstel.stores.length || herstel.pendingBlobs || herstel.stores.some((s) => s.lag !== 0)) return "De back-up wordt nog bijgewerkt.";
  for (const n of blijft) {
    if (n.id === svc.self.id) continue;
    const info = await fetchNodeInfo(svc, n).catch(() => null);
    if (info?.mist !== 0) return "De nieuwe server haalt nog bestanden op.";
  }
  return null;
}

/** Eén stap verder met wat er loopt. */
async function stap(svc: ClusterService, w: Werk) {
  const naar = (fase: Fase, extra: Partial<Werk> = {}) => zet(svc, "plaats_werk", { ...w, ...extra, fase, sinds: Date.now() });
  if (w.fase === "bij") {
    const jobs = w.spawn.map((id) => taak(svc, id));
    if (jobs.some((j) => !j || j.status === "failed")) {
      terugdraaien(svc, w, "mislukt", "Een nieuwe server maken lukte niet. Alles is gebleven zoals het was.");
      return bericht("Je cloud aanpassen lukte niet", "Een nieuwe server maken lukte niet. Alles is gebleven zoals het was.", `mis:${w.begonnen}`);
    }
    if (jobs.some((j) => j!.status !== "done")) return;
    svc.db!.transaction(() => { zetBeleid(svc, w.servers); naar("kijk"); })();
    return;
  }
  if (w.fase === "kijk") {
    const oud = svc.nodes(LEVEND).filter((n) => w.weg.includes(n.id));
    if (oud.some((n) => n.kind === "data")) {
      const drill = w.drill ? taak(svc, w.drill)?.status : null;
      if (Date.now() - w.sinds > KIJK_MAX || drill === "failed") {
        const reden = drill === "failed" ? "De hersteltest van je back-up lukte niet. Daarom is er geen server weggehaald." : "De nieuwe server kreeg niet op tijd alles binnen. Daarom is er geen server weggehaald.";
        terugdraaien(svc, w, "mislukt", reden);
        return bericht("Je cloud aanpassen lukte niet", reden, `mis:${w.begonnen}`);
      }
      if (svc.dnsDirty || Date.now() - w.sinds < ADRES_MS() || await wachtOp(svc, w)) return;
      if (!w.drill) return zet(svc, "plaats_werk", { ...w, drill: createJob(svc, "drill", {}) });
      if (drill !== "done") return;
    }
    // De getuige eerst, de leider als laatste. Elke volgende wacht op de vorige.
    const rang = (n: { id: string; kind: string }) => (n.id === svc.raft.status().leaderId ? 2 : n.kind === "data" ? 1 : 0);
    svc.db!.transaction(() => {
      const remove: string[] = [];
      for (const n of oud.sort((a, b) => rang(a) - rang(b))) remove.push(createJob(svc, "remove", { nodeId: n.id }, remove.at(-1)));
      naar("weg", { remove });
    })();
    return;
  }
  const jobs = (w.remove ?? []).map((id) => taak(svc, id)?.status);
  if (jobs.some((s) => s === "failed")) {
    const reden = "Een oude server weghalen lukte niet. Hij kan nog geld kosten. Kijk bij Waar draait je cloud.";
    naar("mislukt", { fout: reden });
    return bericht("Je cloud aanpassen is niet helemaal gelukt", reden, `mis:${w.begonnen}`);
  }
  if (jobs.some((s) => s !== "done")) return;
  naar("klaar");
  svc.event("plaats", "Je cloud past weer bij je profiel");
  bericht("Je cloud is aangepast", `Alles draait nu op de plek die bij je profiel past, voor ongeveer ${euro(w.bedrag)} per maand.`, `klaar:${w.begonnen}`);
}

const omschrijf = (p: Plan) => [
  ...p.erbij.map((s) => (s.kind === "data" ? `Erbij: een server in ${s.stad} bij ${s.naam}.` : `Erbij: een kleine derde server in ${s.stad} bij ${s.naam}.`)),
  ...p.weg.map((s) => (s.kind === "data" ? `Weg: een server in ${s.stad} bij ${s.naam}.` : `Weg: de derde server in ${s.stad} bij ${s.naam}.`)),
  `Je cloud kost dan ongeveer ${euro(p.bedrag)} per maand, nu ${euro(p.nu)}.`,
].join(" ");

let bekeken = 0;
/** Opnieuw afwegen, en melden of doen wat daaruit komt. */
async function afwegen(svc: ClusterService, v: Voorkeur, now: number) {
  const b = await beeld(svc, 20 * UUR), plan = await maakPlan(svc, v, b);
  if (!plan || !svc.raft.isLeader()) return;
  const wat = kenmerk(plan), vooraf = lees<{ wat: string; op: number }>(svc, "plaats_vooraf");
  if (!wat) { if (vooraf) zet(svc, "plaats_vooraf", null); return; }
  const niet = lees<{ wat: string; tot: number }>(svc, "plaats_niet");
  if (niet?.wat === wat && niet.tot > now) return;
  const laatste = werk(svc);
  const rust = !plan.nodig && !!laatste && laatste.fase === "klaar" && now - laatste.sinds < RUSTDAGEN[v.rust] * DAG;
  if (!v.zelf || plan.vanzelf) {
    if (vooraf) zet(svc, "plaats_vooraf", null);
    if (rust || svc.getSetting("plaats_gemeld") === JSON.stringify(wat)) return;
    zet(svc, "plaats_gemeld", wat);
    return bericht("Advies voor je cloud", `${omschrijf(plan)}${v.zelf && plan.vanzelf ? ` ${plan.vanzelf}` : ""}`, `advies:${now}`);
  }
  if (rust) return;
  if (vooraf?.wat !== wat) {
    zet(svc, "plaats_vooraf", { wat, op: now + VOORAF });
    return bericht("Je cloud past zich morgen aan", `${omschrijf(plan)} Wil je dat niet, houd het dan tegen bij Profiel.`, `vooraf:${now}`);
  }
  if (now < vooraf.op) return;
  // Vlak ervoor nog eens met verse prijzen: een duurder of ander plan begint opnieuw met een aankondiging.
  const vers = await beeld(svc, 10 * 60_000), echt = await maakPlan(svc, v, vers);
  if (!echt || kenmerk(echt) !== wat || echt.vanzelf) return zet(svc, "plaats_vooraf", null);
  try { begin(svc, echt, vers.staat, true, v); } catch (e) { zet(svc, "plaats_vooraf", null); throw e; }
}

/** Op de leider, elke paar seconden: verder met wat er loopt, en een paar keer per dag opnieuw afwegen. */
export async function profielRonde(svc: ClusterService, now = Date.now()) {
  const w = bezig(svc);
  if (w) return stap(svc, w);
  const v = voorkeur(svc);
  if (!v || now - bekeken < 6 * UUR && (lees<{ op: number }>(svc, "plaats_vooraf")?.op ?? Infinity) > now) return;
  if (svc.getSetting("cluster_mode") === "sleeping" || svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) return;
  bekeken = now;
  await afwegen(svc, v, now);
}
/** Alleen voor tests: bij de volgende ronde meteen opnieuw afwegen. */
export const opnieuwAfwegen = () => { bekeken = 0; };

// ───────── Routes ─────────

const trap = (id: (typeof TREDEN)[number]["id"]) => integer(0, TREDEN.find((t) => t.id === id)!.opties.length - 1);
const KEUZE = object({ profiel: { type: "string", enum: PROFIELEN.map((p) => p.id) }, uitval: trap("uitval"), eigendom: trap("eigendom"), prijs: trap("prijs"), rust: trap("rust"), backup: trap("backup"), opslag: trap("opslag"), kracht: trap("kracht"), ruimte: trap("ruimte"),
  max: { type: ["number", "null"], minimum: 1, maximum: 100_000 }, zelf: { type: "boolean" } }, ["profiel", "uitval", "eigendom", "prijs", "rust", "backup", "max", "zelf"]);
const VERS = 10 * 60_000;

export function profielRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const nodig = () => {
    const svc = kern();
    if (!svc?.db) throw fout(400, "Deze cloud draait op een eigen server. Een profiel kiezen heeft dan geen zin.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (Object.values(svc.cfg.providers).some((p) => p.api)) throw fout(409, "Je aanbieder regelt waar je cloud draait.");
    return svc;
  };
  const pad = "/api/cluster/profiel";
  const ingevuld = (svc: ClusterService, p: (typeof PROFIELEN)[number]): Voorkeur => { const nu = voorkeur(svc); return { profiel: p.id, ...p.v, max: nu ? nu.max : totaalBudget(), zelf: nu?.zelf ?? false }; };

  app.get(pad, async () => {
    const svc = kern();
    if (!svc?.db) return { enabled: false };
    if (Object.values(svc.cfg.providers).some((p) => p.api)) return { enabled: false, beheerd: true };
    const b = await beeld(svc, 20 * UUR), v = voorkeur(svc), w = werk(svc), vooraf = lees<{ wat: string; op: number }>(svc, "plaats_vooraf");
    const plan = v ? await maakPlan(svc, v, b) : null;
    return {
      enabled: true, voorkeur: v, treden: TREDEN, max: v ? v.max : totaalBudget(),
      profielen: PROFIELEN.map((p) => { const x = weeg(ingevuld(svc, p), b.lijst, b.staat, b.opslag); return { id: p.id, naam: p.naam, uitleg: p.uitleg, aanrader: !!p.aanrader, v: p.v, bedrag: x?.bedrag ?? null, gehaald: !!x?.gehaald, kort: x ? inHetKort(x.servers) : null }; }),
      plan: plan && { ...plan, wat: kenmerk(plan) }, gevolgen: v && plan ? gevolgen(v, plan.servers, regels(svc, v), { servers: b.staat, regels: regels(svc, null) }) : null,
      vooraf: vooraf && plan && vooraf.wat === kenmerk(plan) ? vooraf.op : null,
      werk: w && { fase: w.fase, sinds: w.sinds, begonnen: w.begonnen, vanzelf: w.vanzelf, fout: w.fout ?? null, wacht: w.fase === "kijk" ? await wachtOp(svc, w) : null },
      terug: !!w && w.fase === "klaar" && Date.now() - w.sinds < TERUG_DAGEN * DAG && w.vorige.length > 0,
      verdeling: svc.verdeling,
      adresVanzelf: adresVanzelf(svc), sleutels: new Set(b.lijst.map((k) => k.provider)).size,
    };
  });

  /** Wat een keuze zou betekenen, zonder iets te bewaren. */
  app.post<{ Body: Voorkeur }>(`${pad}/voorbeeld`, { schema: { body: KEUZE } }, async (req) => {
    const svc = nodig();
    const v = { ...req.body, opslag: req.body.opslag ?? 0, kracht: req.body.kracht ?? 0, ruimte: req.body.ruimte ?? 0 }, b = await beeld(svc, 20 * UUR), plan = await maakPlan(svc, v, b);
    return { plan, kort: plan && inHetKort(plan.servers), gevolgen: plan && gevolgen(v, plan.servers, regels(svc, v), { servers: b.staat, regels: regels(svc, null) }) };
  });

  app.put<{ Body: Voorkeur }>(pad, { schema: { body: KEUZE } }, async (req) => {
    const svc = nodig(), v = { ...req.body, opslag: req.body.opslag ?? voorkeur(svc)?.opslag ?? 0, kracht: req.body.kracht ?? voorkeur(svc)?.kracht ?? 0, ruimte: req.body.ruimte ?? voorkeur(svc)?.ruimte ?? 0 };
    if (v.zelf && v.max === null) throw fout(400, "Vul eerst in wat je cloud hooguit mag kosten. Zonder grens doet hij niets vanzelf.");
    if (bezig(svc)) throw fout(409, "Je cloud is al aan het verhuizen.");
    svc.db!.transaction(() => {
      if (v.kracht && !svc.getSetting("plaats_basis")) svc.setSettingRaw("plaats_basis", String(ramNu()));
      zet(svc, "plaats_voorkeur", v);
      zet(svc, "cluster_policy", { ...(lees<Partial<Policy>>(svc, "cluster_policy") ?? {}), ...BACKUP[v.backup] });
      for (const k of ["plaats_vooraf", "plaats_niet", "plaats_gemeld"]) zet(svc, k, null);
    })();
    svc.verdeelNu();
    svc.event("plaats", "Je profiel is gewijzigd");
    // Wie zelf kiest ziet het advies meteen op het scherm; daar hoeft geen melding over. Vanzelf doen wordt wel eerst aangekondigd.
    bekeken = v.zelf ? 0 : Date.now();
    return { ok: true };
  });

  /** Het advies uitvoeren dat op het scherm stond. Is het intussen anders of duurder, dan eerst opnieuw bekijken. */
  app.post<{ Body: { wat: string; bedrag: number } }>(`${pad}/doen`, { schema: { body: object({ wat: string(2000), bedrag: { type: "number" } }, ["wat", "bedrag"]) } }, async (req) => {
    const svc = nodig(), v = voorkeur(svc);
    if (!v) throw fout(400, "Kies eerst een profiel.");
    const b = await beeld(svc, VERS), plan = await maakPlan(svc, v, b);
    if (!plan || !kenmerk(plan) || kenmerk(plan) !== req.body.wat || plan.bedrag > req.body.bedrag + 0.5) throw fout(409, "Het advies is net veranderd. Bekijk het nog eens.");
    begin(svc, plan, b.staat, false, v);
    return { ok: true };
  });

  /** Tegenhouden wat aangekondigd is, tot het advies of je keuze verandert. */
  app.post(`${pad}/tegen`, async () => {
    const svc = nodig(), x = lees<{ wat: string }>(svc, "plaats_vooraf");
    if (x) { zet(svc, "plaats_niet", { wat: x.wat, tot: Date.now() + 3650 * DAG }); zet(svc, "plaats_vooraf", null); }
    return { ok: true };
  });

  app.post(`${pad}/stop`, async () => {
    const svc = nodig(), w = bezig(svc);
    if (!w) return { ok: true };
    if (w.fase === "weg") throw fout(409, "De oude servers worden al weggehaald. Stoppen kan niet meer; terugdraaien kan zodra het klaar is.");
    terugdraaien(svc, w, "gestopt", "Je hebt het zelf gestopt.");
    return { ok: true };
  });

  /** Terug naar de servers van vóór de laatste aanpassing. Daarna doet je cloud niets meer vanzelf, anders zou hij meteen weer heen gaan. */
  app.post(`${pad}/terug`, async () => {
    const svc = nodig(), w = werk(svc);
    if (!w || w.fase !== "klaar" || Date.now() - w.sinds > TERUG_DAGEN * DAG) throw fout(409, "Er is niets om terug te draaien.");
    const b = await beeld(svc, VERS), over = [...b.staat], servers: PlanServer[] = [];
    for (const s of w.vorige) {
      const i = over.findIndex((x) => x.kind === s.kind && x.provider === s.provider && x.region === s.region && x.size === s.size);
      servers.push(i >= 0 ? over.splice(i, 1)[0] : { ...s, nodeId: null });
    }
    const vast = over.filter((s) => s.vast), weg = over.filter((s) => !s.vast), alle = [...servers, ...vast];
    begin(svc, { servers: alle, erbij: alle.filter((s) => !s.nodeId), weg, bedrag: alle.reduce((a, s) => a + (s.bedrag ?? 0), b.opslag) }, b.staat, false, voorkeur(svc));
    const v = voorkeur(svc);
    if (v) zet(svc, "plaats_voorkeur", { ...v, zelf: false });
    return { ok: true };
  });
}
