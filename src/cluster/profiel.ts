/**
 * Het profiel van je cloud (web/features/profiel.js): wat de eigenaar belangrijk vindt, het advies dat daaruit volgt
 * (afweging.ts), en dat advies uitvoeren, met een druk op de knop of vanzelf.
 *
 * Zonder gekozen profiel gebeurt hier niets. Uitvoeren gaat altijd in deze volgorde, en elke stap staat in de gerepliceerde
 * instellingen, zodat een andere leider verdergaat waar het gebleven was:
 *   bij     nieuwe servers maken; het beleid van het cluster blijft zoals het was. Mislukt er een, dan gaan de nieuwe weer weg.
 *   kijk    het nieuwe beleid geldt. Vóór er een dataserver weggaat: de nieuwe hebben alles, elke opslagplaats is bij, een
 *           hersteltest vanaf de opslag is geslaagd, en iedereen heeft het nieuwe adres kunnen ophalen. Houdt de eigenaar zijn DNS zelf
 *           bij, dan zegt je cloud wat er moet veranderen en wacht hij tot hij ziet dat het klopt (adreshand.ts).
 *   weg     oude servers één voor één weghalen; de leider als laatste (die draagt eerst de leiding over).
 *   los     alleen als de eigenaar voor minder back-ups koos: na een geslaagde hersteltest de overtollige loskoppelen. Bij de aanbieder
 *           wordt niets gewist, en terugdraaien of een zwaarder profiel koppelt ze weer. Dit gebeurt nooit vanzelf.
 * Opslag en back-ups verhuizen nooit. Wat wel meteen met het profiel meegaat, is hoe snel bestanden die je niet opent goedkoper
 * bewaard worden (lagen.ts en verdelen.ts).
 *
 * Instellingen: plaats_voorkeur, plaats_aanbieders (aanbiederkeuze.ts), plaats_toets en aanbieders_oordeel (toets/), plaats_werk (lopend of laatste), plaats_vooraf (aangekondigd), plaats_gemeld, plaats_niet,
 * plaats_los (losgekoppelde back-ups, om ze terug te kunnen zetten), plaats_basis (geheugen van vóór een keuze voor een snellere server),
 * plaats_gegroeid (schijf van de server die je cloud zelf groter maakte).
 */
import os from "node:os";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { gekozen as assistentModel } from "../assistent/modellen.js";
import { geheugenInGebruik } from "../bewaking.js";
import { cloudBedrag, naastServers, type Rest } from "../kosten.js";
import { GEVRAAGD, bovenGrens, kiesGrens, kostenGrens, waaromNietUitgeven, type Uitgave } from "../kostengrens.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { OWNER_ID } from "../users.js";
import { AANBIEDERS_INST, KEUZES, leesKeuzes, magOpslag, magServers, UITGESLOTEN, type Keuze, type Keuzes } from "./aanbiederkeuze.js";
import { opslagStijgt, serverStijgt } from "./aangekondigd.js";
import { adapters, getAdapter, opslagIds } from "./adapters.js";
import { geenNieuweData, geenNieuwePlek, magNieuweServer } from "./geenieuwe.js";
import { adresDomein, adresStand, adresVanzelf, inDns, type AdresStand } from "./adreshand.js";
import { eigenRitme, standaard } from "./backupdoelen.js";
import { keuzes } from "./backupkeuzes.js";
import { BACKUP, KRACHT, PROFIELEN, PROFIEL_IDS, RUIMTE, RUSTDAGEN, TREDEN, kenmerk, kiesOpslag, kiesWeer, profielId, weeg, type Kandidaat, type Opslagplek, type Plan, type PlanServer, type Soort, type Staat, type Voorkeur } from "./afweging.js";
import { BIJ_PROFIEL, PAST_BIJ, plan as updatePlan, wijzig as wijzigUpdate } from "./bijwerktijd.js";
import { gekozen as onderhoudGekozen, stand as onderhoudStand, uitProfiel } from "../onderhoud/keuze.js";
import type { Policy } from "./config.js";
import { dubbelBetaald, dubbelDagen, dubbelStand, voorNiets } from "./dubbel.js";
import { bereikbaar } from "./extraserver.js";
import { gevolgen, inHetKort, type Regels } from "./gevolgen.js";
import { leesGroei, leesKrimp, zetGroei, zetKrimp } from "./groeikeuze.js";
import { estimate, euro, r2, storeOfferId } from "./costs.js";
import { eigenPlek } from "./eigeneisen.js";
import { createJob } from "./jobs.js";
import { neemNaamMee } from "./onderdelen/namen.js";
import { aanbieder } from "./lagen.js";
import { TOON, lijst, prijsBij, prijsStand, serverPrijs } from "./prijzen.js";
import { nogOpTeHalen, sindsVooruit, verder, type Voortgang } from "./kopieertijd.js";
import { besteld, goedkoopst, schijfExtra } from "./schijfmaat.js";
import { houdInhoudBij, metRuimte, schijfNodig, type SchijfNodig } from "./schijfnodig.js";
import { waaromPlanMaat } from "./servermaat.js";
import type { ClusterService } from "./service.js";
import { noteerTijdelijk } from "./tijdelijk.js";
import { ARCHIEF, archiefBijKeuze } from "./opslagprofiel.js";
import { terugStand, type Terug } from "./terugpast.js";
import { makeStore, type StoreConfig } from "./stores.js";
import { achterstand, eisenVan, gemist, KIESBAAR, namen, schoon, standaardEisen, WEGINGEN } from "./toets/eisen.js";
import { CRITERIUM } from "./toets/criteria.js";
import { ooitZwakker } from "./toets/log.js";
import { klasseVoor, toetsKeuze, uitkomsten } from "./toets/score.js";
import { FEATURES, fetchNodeInfo, maat, nodeInfos, type Maat } from "./updates.js";
import { plekkenStraks } from "../zekerheid/straks.js";
import { leesVanzelf, nuOveral } from "../opslag/vanzelf.js";
import { runtime } from "./runtime.js";
import { TELEFOON_FEATURE, telefoonstand } from "./telefoon/leden.js";
import { OPSLAG_FEATURE, opslagstand } from "./opslagstem/leden.js";
import { telefoonKopieVers, thuisGeldt } from "../zekerheid/kopiestand.js";

registreerSoort({ id: "cloud.plaats", onderdeel: "cloud", naam: "Advies over waar je cloud draait", uitleg: "Er is een betere plek voor je servers, of je cloud gaat verhuizen of is verhuisd.", eigenaar: true,
  doen: (m) => (m.sleutel?.startsWith("plaats:advies") ? ["Bekijk het voorstel bij Profiel. Daar staat wat er verandert en wat het kost.", "Voer het door, of laat het zoals het is. Er verandert niets zonder jou."]
    : m.sleutel?.startsWith("plaats:vooraf") ? ["Vind je het goed? Dan hoef je niets te doen.", "Wil je het niet? Open Profiel en tik op Tegenhouden."]
    : m.sleutel?.startsWith("plaats:dns") ? ["Open Profiel. Daar staat welk adres erbij moet en welk weg.", "Pas het aan bij de partij waar je je domein hebt.", "Je cloud ziet het vanzelf en gaat dan verder."]
    : m.sleutel?.startsWith("plaats:mis") ? ["Lees hierboven waarom het niet lukte. Je cloud werkt gewoon door.", "Probeer het later opnieuw bij Profiel, of kies een andere aanbieder."] : ["Je hoeft niets te doen. Bij Profiel zie je waar je cloud nu draait."]), knop: "Naar Profiel" });

registreerSoort({ id: "kosten.grens", onderdeel: "cloud", naam: "Je grens per maand bevestigen", uitleg: "Je cloud past je servers pas zelf aan als jij ja zegt tegen een bedrag per maand.", eigenaar: true,
  doen: ["Kijk of het bedrag klopt, of vul een ander bedrag in.", "Tik op Bevestigen. Dat hoeft maar één keer."], knop: "Grens bevestigen" });
/** Een server met een oudere versie heeft geen knop om te bevestigen. Tot iedereen bij is, vragen we er niet om. */
const GRENS_FEATURE = "kostengrens-v1";
FEATURES.push(GRENS_FEATURE);

const snel = () => process.env.CLUSTER_FAST === "1";
const LEVEND = "status IN ('provisioning','syncing','ready')";
const UUR = 3600e3, DAG = 24 * UUR;
/** Zo lang van tevoren zegt je cloud wat hij vanzelf gaat doen. */
const VOORAF = DAG;
/** Zo lang wachten na de nieuwe adressen: ruim langer dan een adres bewaard mag worden (ttl 300). */
const ADRES_MS = () => (snel() ? 2000 : 30 * 60_000);
/** Staat het nakijken zo lang stil, dan gaat alles terug: dubbele servers kosten dubbel (kopieertijd.ts). */
const KIJK_MAX = DAG;
/** Zo lang heeft de eigenaar om zijn DNS aan te passen, en zo lang wachten we hooguit op wie het oude antwoord nog bewaart. */
const HAND_MAX = 14 * DAG, TTL_MAX = 2 * DAG;
export const TERUG_DAGEN = 30;

type Fase = "bij" | "kijk" | "weg" | "los" | "klaar" | "mislukt" | "gestopt";
/** Een losgekoppelde back-up. De gegevens staan hier zolang terugdraaien kan, en gaan nooit naar een scherm. */
interface Los { sinds: number; store: StoreConfig; /** Wat hij per maand kostte, voor zover bekend. */ kost?: number; /** Toen gaf hij geen antwoord. */ mis?: number }
interface Werk {
  fase: Fase; begonnen: number; sinds: number; vanzelf: boolean;
  /** Waar het heen gaat, waar het vandaan komt en wat daarvan weggaat. */
  servers: PlanServer[]; vorige: PlanServer[]; weg: string[];
  /** Namen van de back-ups die los gaan. */
  los?: string[];
  spawn: string[]; drill?: string; remove?: string[];
  /** Hoe ver het ophalen van bestanden is. */
  voortgang?: Voortgang; /** Gezegd dat het langer dan een dag duurt. */ lang?: true;
  /** De DNS die de eigenaar zelf bijhoudt: sinds wanneer we erop wachten, sinds wanneer hij klopt, en hoelang (s) een ander het oude antwoord bewaart. */
  adres?: { sinds: number; goed: number | null; ttl: number };
  /** Het beleid en de voorkeur van ervoor, om terug te kunnen. */
  beleid: string | null; voorkeur: Voorkeur | null;
  bedrag: number; fout?: string;
  /** Eén server komt in de plaats van deze ene: dan krijgt hij ook zijn eigen naam. */
  naam?: string;
  /** Niet voor het profiel: de eigenaar maakte één server groter of kleiner (vergroten.ts). */
  groter?: boolean; kleiner?: boolean;
  /** Je hele cloud kost daarna zoveel per maand, met alles erbij. Alleen als je cloud hem zelf groter maakte (groeivanzelf.ts). */
  alles?: number;
  /** Formaten die de aanbieder eerder niet kon leveren, en of het ook nu daarop misging. */
  niet?: string[]; nietGemaakt?: true;
}
export const ZELF_GESTOPT = "Je hebt het zelf gestopt.";
const BEZIG: Fase[] = ["bij", "kijk", "weg", "los"];

function lees<T>(svc: ClusterService, key: string): T | null {
  try { return JSON.parse(svc.getSetting(key) || "null") as T | null; } catch { return null; }
}
export const zet = (svc: ClusterService, key: string, v: unknown) => svc.setSettingRaw(key, v === null ? "" : JSON.stringify(v));
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/**
 * Een keuze van vóór de treden `kopie`, `opslag`, `kracht`, `ruimte` en `kleiner` telt als: alle back-ups houden, alles direct bij de hand, en een gewone server die nooit kleiner wordt. Een profiel dat
 * niet meer bestaat, heet voortaan zoals het dichtstbijzijnde (of zoals de aanrader); de treden blijven wat ze waren, dus er verandert niets aan je cloud.
 */
const bestaand = profielId;
const LATER = { beslist: 0, kopie: 2, opslag: 0, kracht: 0, ruimte: 0, kleiner: 0 } as const;
export const voorkeur = (svc: ClusterService) => { const v = lees<Voorkeur & { bijwerken?: unknown }>(svc, "plaats_voorkeur"); if (!v) return v; const { bijwerken: _bij, ...rest } = v; return { ...LATER, ...rest, profiel: bestaand(rest.profiel), eisen: rest.eisen ?? {} }; };
/** De treden die er nog niet waren toen de eigenaar koos. Wijkt zo'n trede af van het profiel, dan heeft hij dat niet zelf aangepast (web/shared/profielverschil.js). */
export const nogNietGekozen = (svc: ClusterService) => { const v = lees<Voorkeur>(svc, "plaats_voorkeur"); return v ? (Object.keys(LATER) as (keyof typeof LATER)[]).filter((k) => v[k] === undefined) : []; };
/** Het scherm stuurt altijd alle treden mee. Zo'n trede die blijft zoals hij was, slaan we niet op als eigen keuze. */
export function zonderLater(svc: ClusterService, v: Voorkeur): Voorkeur {
  if (voorkeur(svc)?.profiel !== v.profiel) return v;
  const weg = nogNietGekozen(svc).filter((k) => v[k] === LATER[k]);
  return Object.fromEntries(Object.entries(v).filter(([k]) => !(weg as string[]).includes(k))) as unknown as Voorkeur;
}
/** De grens per maand die telt. Gebruik deze, en niet `max` uit de voorkeur: dat is alleen het bedrag dat ooit bij Profiel werd ingevuld. */
const grensNu = (svc: ClusterService) => kostenGrens((k) => svc.getSetting(k));
const metGrens = (svc: ClusterService, v = voorkeur(svc)) => v && { ...v, max: grensNu(svc).bedrag };
export const werk = (svc: ClusterService) => lees<Werk>(svc, "plaats_werk");
/** Wanneer je cloud zich vanzelf aan het profiel aanpast, als dat is aangekondigd. */
export const profielOp = (svc: ClusterService) => lees<{ op: number }>(svc, "plaats_vooraf")?.op ?? null;
const bezig = (svc: ClusterService) => { const w = werk(svc); return w && BEZIG.includes(w.fase) ? w : null; };

// ───────── Wat er te kiezen is ─────────

/** Geheugen dat een server minstens nodig heeft. Een server van 2 GB meldt er zelf iets minder. */
const ramNu = () => Math.max(2, Math.round((os.totalmem() / 2 ** 30) * 1.05 * 2) / 2 - 0.5);
/**
 * Geheugen (GB) waar je cloud het ook mee kan, als de eigenaar een kleinere server goed vindt: wat hier de laatste twee dagen bijna altijd genoeg
 * was met een derde erbij, wat de assistent op de server nodig heeft, en nooit minder dan 2 GB (eigeneisen.ts).
 */
const ramKlein = () => Math.max(2, (geheugenInGebruik() / 1024) * 1.33, (assistentModel()?.totaal ?? 0) / 1024);
type Nodig = (v: Pick<Voorkeur, "kopie" | "opslag"> | null) => SchijfNodig;
/** Hoe groot de schijf van een nieuwe server bij deze keuze moet zijn (schijfnodig.ts). */
function nodigNu(svc: ClusterService): Nodig {
  if (snel()) return () => ({ nu: 0, straks: 0, groei: false });
  void houdInhoudBij(svc);
  return schijfNodig(svc);
}

/** Alle plekken waar je cloud met zijn eigen sleutels een server kan maken, met prijs. */
async function kandidaten(svc: ClusterService, maxOud: number, mag: Keuzes, ruimte: Nodig) {
  const klasse = klasseVoor(svc), uit: Kandidaat[] = [], stil: string[] = [];
  // Niet kleiner dan de server die er nu staat: daar past alles in. Behalve als hij groter werd door een keuze voor snelheid. Kleiner staat er
  // apart bij (`minder`), voor wie dat goed vindt.
  const nodig = snel() ? 0.5 : Math.min(ramNu(), Number(svc.getSetting("plaats_basis")) || Infinity), klein = Math.min(nodig, ramKlein());
  // Hoeveel er op de schijf moet, hangt af van wat er van je servers af mag. Per keuze dus een andere maat, met en zonder wat er nog bij komt.
  const per = [{ kopie: 0, opslag: 0 }, ...TREDEN.find((t) => t.id === "opslag")!.opties.map((_, opslag) => ({ kopie: 2, opslag }))].map(ruimte);
  const schijven = [...new Set(per.flatMap((n) => [n.nu, n.straks]).flatMap((vol) => RUIMTE.map((gb) => Math.max(vol, gb))))];
  await Promise.all(Object.entries(svc.cfg.providers).map(async ([id, velden]) => {
    const a = getAdapter(id);
    if (!a?.servers || velden.api) return;
    let gelukt = false;
    await Promise.all(a.servers.regions.filter((r) => !r.uit).map(async (r) => {
      const f = await lijst(svc, id, r.id, maxOud);
      if (!f) return;
      gelukt ||= f.sizes.some((x) => !x.uit && x.monthly !== null);
      const gehad = new Set<string>();
      // Per trede van snelheid en ruimte het goedkoopste formaat; de afweging kiest daaruit wat bij de voorkeur past.
      const zoek = (kind: Soort, ram: number, cpus: number, gb: number, traag = false) => {
        if (!magNieuweServer(id, r.id, kind)) return;
        const s = goedkoopst(f.sizes, a.servers!.schijf, velden, f.schijf, { ram, cpus, gb, traag });
        if (!s) return;
        const sleutel = `${kind}/${s.size}/${s.gb}`;
        if (gehad.has(sleutel)) return;
        gehad.add(sleutel);
        uit.push({ kind, provider: id, naam: a.name, region: r.id, stad: r.city, country: r.country, size: s.size, bedrag: s.prijs + f.bij, oordeel: magServers(mag, id) ? klasse(id) : UITGESLOTEN, cpus: s.cpus, ram: s.ramGb, schijf: s.gb, ...(kind === "data" && s.ramGb < nodig ? { minder: true } : {}), ...(traag ? { traag } : {}) });
      };
      for (const ram of klein < nodig ? [nodig, klein] : [nodig]) for (const k of KRACHT) for (const gb of schijven) for (const traag of [false, true]) zoek("data", Math.max(ram, k.ram), k.cpus, gb, traag);
      for (const traag of [false, true]) zoek("witness", 0.5, 0, 0, traag);
    }));
    if (!gelukt && magServers(mag, id)) stil.push(a.name);
  }));
  // Altijd dezelfde volgorde, anders wisselt bij gelijke prijs het advies.
  return { lijst: uit.sort((a, b) => a.bedrag - b.bedrag || `${a.provider}/${a.region}`.localeCompare(`${b.provider}/${b.region}`)), stil };
}

export function staat(svc: ClusterService, mag: Keuzes): Staat[] {
  const infos = nodeInfos(svc);
  const klasse = klasseVoor(svc);
  const alle = svc.nodes(LEVEND);
  return alle.map((n) => {
    const a = getAdapter(n.provider), r = a?.servers?.regions.find((x) => x.id === n.region);
    const p = serverPrijs(svc, n);
    const m: Partial<Maat> = n.id === svc.self.id ? maat() : infos[n.id]?.maat ?? {}, gb = a?.servers?.schijf?.prijsGb;
    const extra = n.provider === "manual" ? 0 : schijfExtra(gb, m.schijf); // hij meet zelf iets minder dan er betaald wordt
    // Zonder maat telt de schijf niet als 25 GB: dan is het bedrag onbekend, en beslist de eigenaar.
    return { kind: n.kind, nodeId: n.id, provider: n.provider, naam: n.provider === "manual" ? "Eigen server" : a?.name ?? n.provider, region: n.region ?? "", stad: r?.city ?? eigenPlek(n, alle), country: r?.country ?? n.country ?? "",
      size: n.size ?? "", bedrag: p === null || extra === null ? null : p + (n.provider === "manual" ? 0 : prijsBij(svc, n.provider, n.region) + extra), ...m,
      oordeel: n.provider === "manual" ? "eigen" : magServers(mag, n.provider) ? klasse(n.provider) : UITGESLOTEN, vast: n.provider === "manual" || !n.server_id || !svc.cfg.providers[n.provider] };
  });
}

/** Wat je opslag per maand kost en wat er verder onder je grens valt, en of dat van elke aanbieder bekend is. */
export async function opslagKosten(svc: ClusterService) {
  const k = await svc.kostenStand(false).catch(() => null);
  return { opslag: (k?.providers ?? []).reduce((a, p) => a + (p.storage ?? 0), 0), /** Komt er volgende maand bij, als dat al is aangekondigd. */ opslagStijgt: opslagStijgt(svc, k?.providers ?? []), opslagBekend: !!k && k.providers.every((p) => p.storage !== null), rest: naastServers(k, (key) => svc.getSetting(key)), verkeerBekend: !!k && k.providers.every((p) => p.verkeer !== null) };
}

interface Beeld { nodig: Nodig; lijst: Kandidaat[]; stil: string[]; staat: Staat[]; opslag: number; opslagStijgt: number; opslagBekend: boolean; rest: Rest; verkeerBekend: boolean; opslagen: Opslagplek[]; /** Eerder losgekoppeld; kan weer mee. */ losse: (Opslagplek & { kost: number })[] }
/** `mag`: welke aanbieders de eigenaar wil; bij een voorbeeld een keuze die nog niet bewaard is. */
async function beeld(svc: ClusterService, maxOud: number, mag = leesKeuzes(svc)): Promise<Beeld> {
  const nodig = nodigNu(svc), { lijst, stil } = await kandidaten(svc, maxOud, mag, nodig);
  const kosten = await opslagKosten(svc), losse = losNu(svc).filter((x) => Date.now() - (x.mis ?? 0) > DAG);
  return { nodig, lijst, stil, staat: staat(svc, mag), ...kosten, opslagen: opslagen(svc, mag, svc.cfg.stores),
    losse: opslagen(svc, mag, losse.map((x) => x.store)).map((s, i) => ({ ...s, kost: losse[i].kost ?? 0 })) };
}

const opslagBij = (s: StoreConfig) => aanbieder(s) ?? storeOfferId(s.name, opslagIds());
/** Deze back-ups, met wat de laatste meting van de kosten ervan weet. */
function opslagen(svc: ClusterService, mag: Keuzes, stores: StoreConfig[]): Opslagplek[] {
  const klasse = klasseVoor(svc);
  return stores.map((s) => {
    const id = opslagBij(s), a = id ? getAdapter(id) : undefined, m = svc.opslagMaten?.find((x) => x.name === s.name);
    return { naam: s.name, provider: id ?? s.name, bedrijf: a?.name ?? (s.eigen ? `Eigen machine ${s.eigen}` : s.name), plek: a?.storage?.regions.find((r) => r.id === s.region)?.label ?? "", oordeel: !id ? "eigen" : magOpslag(mag, id) ? klasse(id) : UITGESLOTEN,
      heel: !!m && m.bytes !== null && !m.archief, bekend: !!m && m.bytes !== null && (m.pricePerGbMonth !== null || !!m.step), werk: s.purpose === "replica" };
  });
}
/** Wat de opslag met deze namen per maand kost, voor zover bekend. */
const opslagKost = (svc: ClusterService, namen: string[]) => estimate([], (svc.opslagMaten ?? []).filter((m) => namen.includes(m.name)), (id) => id).total;

/** Staat deze back-up op een eigen machine achter hetzelfde internetadres als alle servers met je gegevens? */
function zelfdePlek(svc: ClusterService, naam: string, servers: PlanServer[]) {
  const c = svc.cfg.stores.find((s) => s.name === naam), ip = c?.eigen ? new URL(c.endpoint!).hostname : null, data = servers.filter((s) => s.kind === "data");
  return !!ip && data.length > 0 && data.every((s) => svc.nodes(LEVEND).find((n) => n.id === s.nodeId)?.ipv4 === ip);
}
/** Bij elke plek erbij of de aanbieder een harde eis van deze keuze mist, en hoeveel trappen hij achterloopt (toets/eisen.ts). */
function metEisen(svc: ClusterService, v: Voorkeur, b: Beeld): Beeld {
  const eisen = eisenVan(v), al = new Map<string, { mist: boolean; achter: number }>();
  const van = (id: string) => { if (!al.has(id)) { const u = uitkomsten(svc, id); al.set(id, { mist: gemist(eisen, u).some((c) => c !== "soevereiniteit"), achter: achterstand(eisen, u) }); } return al.get(id)!; };
  const erbij = <T extends { provider: string }>(x: T): T => (x.provider === "manual" ? x : { ...x, ...van(x.provider) });
  return { ...b, lijst: b.lijst.map(erbij), staat: b.staat.map(erbij) };
}
/** De afweging voor servers en back-ups samen. `eisen` uit: zoals het zou zijn zonder de criteria voor aanbieders. */
function weegAlles(svc: ClusterService, v: Voorkeur, alles: Beeld, eisen = true): Plan | null {
  const b = eisen ? metEisen(svc, v, alles) : alles;
  const weer = kiesWeer(v, b.opslagen, b.losse);
  const k = kiesOpslag(v, [...b.opslagen, ...weer], b.staat.filter((s) => s.kind === "data").map((s) => s.provider), (namen) => opslagKost(svc, namen));
  const straks = (k.los.length ? Math.min(b.opslag, opslagKost(svc, b.opslagen.filter((s) => !k.los.includes(s)).map((s) => s.naam))) : b.opslag) + weer.reduce((a, s) => a + s.kost, 0);
  const n = b.nodig({ kopie: v.kopie, opslag: v.opslag });
  const p = metRuimte(b.lijst, n, (lijst) => weeg(v, lijst, b.staat, straks, { los: k.los, weer, opslagNu: b.opslag }, telefoonstand(svc), opslagstand(svc, (naam) => !k.los.some((s) => s.naam === naam)), b.rest));
  if (!p) return null;
  p.letOp.push(...k.letOp);
  if (v.kopie >= 2 && b.opslagen.length + weer.length === 1) p.letOp.push("Je hebt maar één back-up gekoppeld. Koppel er een bij in Aanbieders, of op een eigen machine bij Eigen servers.");
  if (k.los.length) p.letOp.push(`Er wordt niets gewist. De back-up bij ${[...new Set(k.los.map((s) => s.bedrijf))].join(" en ")} kost nog geld tot je hem daar zelf weggooit.`);
  const over = [...b.opslagen, ...weer].filter((s) => !k.los.includes(s)), bij = new Set([...over.map((s) => s.provider), ...p.servers.filter((s) => s.kind === "data").map((s) => s.provider)]);
  if (v.kopie === 0 && over.length === 1 && bij.size === 1) p.letOp.push("Je server en je enige back-up staan bij hetzelfde bedrijf. Raak je dat account kwijt, dan ben je alles kwijt.");
  if (over.length === 1 && zelfdePlek(svc, over[0].naam, p.servers)) p.letOp.push("Je enige back-up staat op dezelfde plek als je server. Bij brand of diefstal ben je alles kwijt. Zet er een back-up ergens anders bij.");
  const model = v.kleiner ? assistentModel() : null;
  if (model && model.totaal > 2048 && !snel()) p.letOp.push(`Je cloud blijft groot genoeg voor de assistent op je server (${model.naam}). Zet je die uit, dan kan een kleinere server ook.`);
  if (v.kopie === 0 && v.opslag) p.letOp.push("Met één back-up blijven oude bestanden gewoon op je server staan.");
  return p;
}

/** De eigenaar houdt zijn DNS zelf bij: het kan wel, maar niet vanzelf. */
export const HAND = "Hierbij pas je zelf je DNS aan. Je cloud zegt precies wat er moet veranderen, kijkt het na, en haalt de oude server daarna pas weg.";
export const HAND_ZELF = "Hierbij pas je zelf je DNS aan. Daarom begint je cloud er pas aan als jij dat zegt.";
const GEEN_DOMEIN = "Je cloud heeft nog geen eigen domein. Gaat deze server weg, dan is je cloud niet te vinden. Stel eerst een domein in.";
const raaktAdres = (p: Pick<Plan, "weg">) => p.weg.some((s) => s.kind === "data");

/** Een advies dat door de beoordeling van een aanbieder komt, voert je cloud niet uit zichzelf uit, behalve als de eigenaar dat wil (toets/score.ts, SLECHTER). */
const DOOR_OORDEEL = "Dit advies komt door de beoordeling van een aanbieder. Daarom beslis jij.";
function doorOordeel(svc: ClusterService, v: Voorkeur, b: Beeld, p: Plan) {
  const kaal = weegAlles(svc, v, b, false);
  return (!!kaal && kenmerk(kaal) !== kenmerk(p)) || p.weg.some((s) => ooitZwakker(svc, s.provider, "soevereiniteit"));
}
/** Wat er in gebruik is en een eis mist terwijl het advies er niets aan doet: opslag verhuist nooit, en een server die vaststaat ook niet. */
function blijftMissen(svc: ClusterService, v: Voorkeur, p: Plan, opslag: string[]): string[] {
  const eisen = eisenVan(v), mist = (id: string) => gemist(eisen, uitkomsten(svc, id)).filter((c) => c !== "soevereiniteit"), naam = (id: string) => getAdapter(id)?.name ?? id;
  return [
    ...[...new Set(p.servers.filter((s) => s.nodeId && s.provider !== "manual").map((s) => s.provider))].filter((id) => mist(id).length).map((id) => `${naam(id)} voldoet niet aan je eis voor: ${namen(mist(id))}. De server daar blijft werken.`),
    ...[...new Set(opslag)].filter((id) => mist(id).length).map((id) => `De opslag bij ${naam(id)} voldoet niet aan je eis voor: ${namen(mist(id))}. Opslag verplaatst je cloud nooit zelf. Dat doe je in Beheer.`),
  ];
}

/** Zo lang draaien oude en nieuwe servers ongeveer naast elkaar. Pas je zelf je DNS aan, dan kan dat veel langer duren. */
const naastElkaar = (svc: ClusterService, v: Voorkeur | null, b: Pick<Beeld, "nodig">, p: Pick<Plan, "weg">) => dubbelDagen(b.nodig(v).nu) + (raaktAdres(p) && !adresVanzelf(svc) ? (HAND_MAX + TTL_MAX) / DAG : 0);
/** De btw over wat aanbieders rekenen, als de eigenaar die invulde. */
const metBtw = (svc: ClusterService) => naastServers(null, (key) => svc.getSetting(key)).keer;

/** Wat terugdraaien nu zou doen, en of alles daar nog op past (terugpast.ts). null = er is niets om terug te draaien. */
async function terugNu(svc: ClusterService, w: Werk, b: Beeld, maxOud: number): Promise<Terug | null> {
  if (w.fase !== "klaar" || Date.now() - w.sinds > TERUG_DAGEN * DAG || !w.vorige.length) return null;
  const v = voorkeur(svc), kijk = () => { const nodig = nodigNu(svc); return terugStand(svc, w.vorige, b, { nodig: nodig(v).nu, grens: grensNu(svc), dagen: (weg) => naastElkaar(svc, v, { nodig }, { weg }), maxOud }); };
  let t = await kijk();
  // Vlak na een herstart is nog niet uitgerekend wat een nieuwe server ophaalt. Dan lijkt alles meer ruimte te vragen dan het doet, dus wachten we even.
  if (t.niet) { await Promise.race([houdInhoudBij(svc), new Promise((r) => setTimeout(r, 3000).unref())]); t = await kijk(); }
  return t.erbij.length || t.weg.length || losNu(svc).some((x) => w.los?.includes(x.store.name)) ? t : null;
}

/** Zou het bedrag zonder de extra schijf nog binnen de grens passen? Dan komt het overschrijden alleen door het meetellen. */
function schijfDuwtOver(svc: ClusterService, b: Beeld, grens: number) {
  const infos = nodeInfos(svc);
  let extra = 0;
  for (const s of b.staat) {
    if (s.bedrag === null || s.provider === "manual") continue;
    const gb = getAdapter(s.provider)?.servers?.schijf?.prijsGb, gemeten = s.nodeId === svc.self.id ? maat().schijf : infos[s.nodeId!]?.maat?.schijf;
    extra += schijfExtra(gb, gemeten) ?? 0;
  }
  if (extra < 0.005) return false;
  const nu = r2((b.staat.reduce((a, s) => a + (s.bedrag ?? 0), 0) + b.opslag) * b.rest.keer + b.rest.erbij);
  const zonder = r2(nu - extra * b.rest.keer);
  return nu > grens + 0.005 && zonder <= grens + 0.005;
}

/** Voor Kosten: wat het gekozen advies per maand scheelt. Null als er niets te kiezen valt of een prijs ontbreekt. Bedragen zonder btw, behalve `eenmalig` zoals het plan die al rekent. */
export async function adviesVoorKosten(svc: ClusterService): Promise<{ scheelt: number; eenmalig: number | null; minderVeilig: boolean } | null> {
  if (!svc.db || Object.values(svc.cfg.providers).some((p) => p.api)) return null;
  const v = voorkeur(svc); if (!v) return null;
  const b = await beeld(svc, TOON), plan = await maakPlan(svc, v, b);
  if (!plan || plan.onbekend) return null;
  const scheelt = r2(plan.nu - plan.bedrag); if (scheelt < 0.5) return null;
  const keer = b.rest.keer || 1;
  return { scheelt, eenmalig: plan.eenmalig == null ? null : r2(plan.eenmalig / keer), minderVeilig: plan.los.length > 0 };
}

async function maakPlan(svc: ClusterService, v: Voorkeur, b: Beeld): Promise<Plan | null> {
  const p = weegAlles(svc, v, b);
  if (!p) return null;
  p.eenmalig = !p.erbij.length ? 0 : p.weg.some((s) => s.bedrag === null) ? null : r2((p.weg.reduce((a, s) => a + s.bedrag!, 0) * b.rest.keer * naastElkaar(svc, v, b, p)) / 30);
  const klasse = klasseVoor(svc), weg = new Set(p.los.map((s) => s.naam));
  const bij = svc.cfg.stores.filter((s) => !weg.has(s.name)).map((s) => storeOfferId(s.name, opslagIds()));
  if (v.uitval >= 3 && bij.length && new Set(bij).size < 2) p.letOp.push("Al je opslag staat bij één bedrijf. Zet er in Beheer een kopie bij een ander bedrijf bij.");
  if (v.eigendom && bij.some((id) => id && ["niet", ...(v.eigendom === 2 ? ["kanttekening", "deels"] : [])].includes(klasse(id)))) p.letOp.push("Je opslag staat bij een bedrijf dat niet bij je keuze past. Opslag verplaatst je cloud nooit zelf. Dat doe je in Beheer.");
  p.letOp.push(...blijftMissen(svc, v, p, bij.filter((id): id is string => !!id)));
  // Wat groter werd omdat het vol raakte, maakt je cloud niet uit zichzelf weer kleiner.
  const gegroeid = (lees<{ schijf: number }>(svc, "plaats_gegroeid")?.schijf ?? 0) * 0.88, metSchijf = (l: PlanServer[]) => l.flatMap((s) => (s.kind === "data" && s.schijf ? [s.schijf] : []));
  if (gegroeid && metSchijf(p.weg).some((gb) => gb >= gegroeid) && metSchijf(p.erbij).some((gb) => gb < gegroeid)) p.vanzelf ??= "Je server werd groter omdat hij vol raakte. Dit plan maakt hem weer kleiner. Daarom beslis jij.";
  p.vanzelf ??= waaromPlanMaat(svc, p.weg, p.erbij);
  if (toetsKeuze(svc).slechter < 2 && kenmerk(p) && doorOordeel(svc, v, b, p)) p.vanzelf ??= DOOR_OORDEEL;
  if (kenmerk(p)) {
    const g = grensNu(svc), stijgt = (p.servers.reduce((a, s) => a + serverStijgt(svc, s), b.opslagStijgt)) * b.rest.keer, uitgave = { straks: p.onbekend || !b.opslagBekend || !b.verkeerBekend ? null : r2(p.alles + stijgt), eenmalig: p.eenmalig, ...(r2(stijgt) ? { stijgt: true as const } : {}) };
    p.vanzelf ??= waaromNietUitgeven(g, uitgave); p.over = bovenGrens(g, uitgave);
    // Alleen door het meetellen van grotere schijven boven de grens: niets kopen en niets weghalen.
    if (g.bedrag !== null && schijfDuwtOver(svc, b, g.bedrag)) p.vanzelf ??= "Het bedrag is hoger omdat grotere schijven nu meetellen. Je betaalt niet meer dan eerst. Daarom beslis jij.";
  }
  if (v.max !== null && !b.opslagBekend) p.letOp.push("De kosten van je opslag zijn nog niet bekend. Die tellen niet mee.");
  if (b.stil.length) p.letOp.push(`Van ${b.stil.join(" en ")} zijn de prijzen nu niet bekend.`);
  if (!adresVanzelf(svc)) {
    if (raaktAdres(p)) { p.letOp.push(adresDomein(svc) ? HAND : GEEN_DOMEIN); p.vanzelf ??= HAND_ZELF; }
    else if (p.erbij.some((s) => s.kind === "data")) p.letOp.push("Zet het adres van de nieuwe reserve er daarna zelf bij in je DNS. Zonder dat adres kan hij het niet overnemen.");
  }
  return p;
}

/** Uit welke aanbieders je kunt kiezen, waarvoor, en wat er nu staat. Een testaanbieder alleen als hij in gebruik is. */
function aanbieders(svc: ClusterService) {
  const k = leesKeuzes(svc), servers = svc.nodes(LEVEND).map((n) => n.provider), opslag = svc.cfg.stores.map(opslagBij), v = voorkeur(svc), eisen = v && eisenVan(v);
  const tel = (l: (string | null)[], id: string) => l.filter((x) => x === id).length;
  return adapters().filter((a) => a.id !== "custom" && (a.servers || a.storage) && (!a.testOnly || svc.cfg.providers[a.id]))
    .map((a) => ({ id: a.id, naam: a.name, keuze: k[a.id] ?? "alles" as Keuze, kanServers: !!a.servers, kanOpslag: !!a.storage, land: a.home, sleutel: !!svc.cfg.providers[a.id], servers: tel(servers, a.id), opslag: tel(opslag, a.id), mist: eisen ? gemist(eisen, uitkomsten(svc, a.id)) : [], ...(geenNieuweData(a.id) ? { geenNieuweData: geenNieuweData(a.id) } : {}), ...(a.servers?.regions.some((r) => geenNieuwePlek(a.id, r.id)) ? { geenNieuwePlek: a.servers.regions.map((r) => geenNieuwePlek(a.id, r.id)).find(Boolean) } : {}) }))
    .sort((a, b) => Number(b.servers + b.opslag > 0) - Number(a.servers + a.opslag > 0) || Number(b.sleutel) - Number(a.sleutel) || a.naam.localeCompare(b.naam));
}

/** De regels onder een voorkeur; zonder voorkeur wat er nu geldt. */
function regels(svc: ClusterService, v: Voorkeur | null, plan?: Pick<Plan, "los" | "weer">, eigen: Pick<Regels, "thuis" | "opTelefoon"> = {}): Regels {
  const pol = svc.policy(), oud = v ?? voorkeur(svc);
  const bedrijf = (s: StoreConfig) => { const id = opslagBij(s); return id ? getAdapter(id)?.name ?? id : s.eigen ? `Eigen machine ${s.eigen}` : s.name; };
  const beleid = v ? BACKUP[v.backup] : pol;
  return { snapshotEveryHours: keuzes(svc).uren ?? beleid.snapshotEveryHours, proefDagen: eigenRitme(svc).terug ?? standaard("terug", beleid), retentionDays: pol.retentionDays,
    opslag: oud?.kopie === 0 ? 0 : oud?.opslag ?? 0, kopieen: [...svc.cfg.stores.filter((s) => !plan?.los.some((l) => l.naam === s.name)).map(bedrijf), ...(plan?.weer ?? []).map((s) => s.bedrijf)], ...eigen,
    telefoon: v ? v.beslist === 1 : !!svc.raft.stemtTelefoon, ...((v ? v.beslist === 2 : svc.raft.stemtOpslag) ? { opslagstem: opslagstand(svc, (naam) => !plan?.los.some((l) => l.naam === naam)).plekken } : {}) };
}

/** Haalt een NAS een kopie op, en staat er een op een telefoon? */
const eigenKopie = () => { const t = thuisGeldt(); return { thuis: t.aan && !t.verlopen, opTelefoon: telefoonKopieVers() }; };

const aantalKopieen = (svc: ClusterService, p: Plan) => svc.cfg.stores.length - p.los.length + p.weer.length;

/** Losgekoppelde back-ups die niet intussen weer gekoppeld zijn. */
const losNu = (svc: ClusterService) => (lees<Los[]>(svc, "plaats_los") ?? []).filter((x) => !svc.cfg.stores.some((s) => s.name === x.store.name));
/** Waar alles staat als dit plan is doorgevoerd, voor de tekening. */
const straks = (svc: ClusterService, plan: Plan | null, thuis: boolean, beslist = 0) => plan && plekkenStraks(svc, plan, losNu(svc).map((x) => x.store), thuis, beslist === 1 ? "telefoon" : beslist === 2 ? "opslag" : null);

/**
 * Losgekoppelde back-ups weer gebruiken; je cloud vult zelf aan wat ze intussen misten. Geeft er een geen antwoord, dan laat het advies hem
 * een dag met rust (`mis`). Is `alles` nodig, dan wordt er in dat geval niets gekoppeld en volgt een fout.
 */
async function koppelWeer(svc: ClusterService, namen: string[], alles: boolean) {
  const terug = losNu(svc).filter((x) => namen.includes(x.store.name)), kapot = new Set<string>();
  for (const { store } of terug) await makeStore(store).list("manifest").catch((e: Error) => { kapot.add(store.name); svc.event("store", `De losgekoppelde back-up ${store.name} is nu niet te lezen: ${e.message}`, "warn"); });
  if (kapot.size) zet(svc, "plaats_los", (lees<Los[]>(svc, "plaats_los") ?? []).map((x) => (kapot.has(x.store.name) ? { ...x, mis: Date.now() } : x)));
  if (kapot.size && alles) throw fout(409, "Een back-up die je eerder loskoppelde geeft geen antwoord. Je cloud laat hem nu weg uit het advies. Bekijk het nog eens.");
  const goed = terug.filter((x) => !kapot.has(x.store.name));
  if (!goed.length) return;
  await svc.zetBeheer({ stores: [...svc.cfg.stores, ...goed.map((x) => x.store)] });
  zet(svc, "plaats_los", (lees<Los[]>(svc, "plaats_los") ?? []).filter((x) => !goed.some((g) => g.store.name === x.store.name)));
  svc.event("config", "Een losgekoppelde back-up wordt weer gebruikt");
}

// ───────── Uitvoeren ─────────

export function magBeginnen(svc: ClusterService) {
  if (!svc.raft.isLeader() || !svc.db) throw fout(409, "Even geduld: het cluster wisselt van leider");
  if (svc.getSetting("cluster_mode") === "sleeping") throw fout(409, "Je cloud slaapt. Maak hem eerst wakker.");
  if (bezig(svc)) throw fout(409, "Je cloud is al aan het verhuizen.");
  if (svc.db.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) throw fout(409, "Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.");
}

/** Alleen bij een aanbieder waar je de schijf zelf kiest, en voor een server met je gegevens. Een server die er al staat meet iets minder. */
const schijfKeuze = (s: PlanServer) => (s.kind === "data" && s.schijf && getAdapter(s.provider)?.servers?.schijf?.kies ? { disk: s.nodeId ? besteld(s.schijf) : s.schijf } : {});

/** Het beleid waar zelfherstel zich aan houdt: precies deze servers. */
function zetBeleid(svc: ClusterService, servers: PlanServer[]) {
  const tel = (k: Soort) => servers.filter((s) => s.kind === k).length;
  const placement: Policy["placement"] = servers.filter((s) => svc.cfg.providers[s.provider] && s.region && s.size).map((s) => ({ provider: s.provider, region: s.region, size: s.size, country: s.country, kind: s.kind, ...schijfKeuze(s) }));
  const nu = lees<Partial<Policy>>(svc, "cluster_policy") ?? {};
  zet(svc, "cluster_policy", { ...nu, minDataNodes: tel("data"), witnesses: tel("witness"), autoHeal: true, ...(placement.length ? { placement } : {}) });
}

export function begin(svc: ClusterService, plan: Pick<Plan, "servers" | "erbij" | "weg" | "bedrag"> & Partial<Pick<Plan, "los">>, nu: Staat[], vanzelf: boolean, vorigeKeuze: Voorkeur | null, groter = false, groei?: { uitgave?: Uitgave; niet?: string[]; krimpen?: true }) {
  magBeginnen(svc);
  const naam = plan.erbij.length === 1 && plan.weg.length === 1 && plan.erbij[0].kind === plan.weg[0].kind ? plan.weg[0].nodeId : null;
  if (raaktAdres(plan) && !adresVanzelf(svc) && !adresDomein(svc)) throw fout(409, GEEN_DOMEIN);
  for (const s of plan.erbij) if (!svc.cfg.providers[s.provider]) throw fout(409, `Je cloud heeft geen sleutel van ${s.naam} meer. Vul hem in bij Aanbieders.`);
  svc.db!.transaction(() => {
    const spawn = plan.erbij.map((s) => createJob(svc, "spawn", { kind: s.kind, provider: s.provider, region: s.region, size: s.size, country: s.country, ...schijfKeuze(s), ...(groei?.uitgave ? (groei.krimpen ? { krimpen: groei.uitgave } : { groei: groei.uitgave }) : {}) }));
    const w: Werk = { fase: "bij", begonnen: Date.now(), sinds: Date.now(), vanzelf, servers: plan.servers, vorige: nu.map(({ vast: _v, oordeel: _o, ...s }) => s), weg: plan.weg.map((s) => s.nodeId!), los: (plan.los ?? []).map((s) => s.naam), spawn, beleid: svc.getSetting("cluster_policy") ?? null, voorkeur: vorigeKeuze, bedrag: plan.bedrag, ...(naam ? { naam } : {}), ...(groter ? { groter } : {}), ...(groei?.krimpen ? { kleiner: true } : {}), ...(groei?.uitgave ? { alles: groei.uitgave.straks ?? undefined, niet: groei.niet } : {}) };
    zet(svc, "plaats_werk", w);
    zet(svc, "plaats_vooraf", null);
  })();
  svc.event("plaats", groei ? "Je cloud maakt een server vanzelf groter, binnen je grens" : groter ? "Je cloud maakt een server groter" : vanzelf ? "Je cloud past zich vanzelf aan je profiel aan" : "Je cloud wordt aangepast aan je profiel");
}

const taak = (svc: ClusterService, id: string) => svc.db!.prepare("SELECT status, state, error FROM cluster_jobs WHERE id = ?").get(id) as { status: string; state: string; error: string | null } | undefined;
/** Je cloud bestelde de server niet, want het mocht intussen niet meer (jobs.ts). */
const nietBesteld = (t: { state: string } | undefined) => { try { return JSON.parse(t?.state ?? "{}").nee as string | undefined; } catch { return undefined; } };
const nodeVan = (svc: ClusterService, id: string) => { try { return JSON.parse(taak(svc, id)?.state ?? "{}").nodeId as string | undefined; } catch { return undefined; } };

const bericht = (titel: string, tekst: string, sleutel: string) => { meld(OWNER_ID, "cloud.plaats", { eigen: true, titel, tekst, link: "instellingen/profiel", sleutel: `plaats:${sleutel}` }); };

/** Terug naar hoe het was: het oude beleid geldt weer en wat er nieuw bij kwam gaat weg. Kan zolang er nog niets is weggehaald. */
function terugdraaien(svc: ClusterService, w: Werk, fase: "mislukt" | "gestopt", reden: string) {
  svc.db!.transaction(() => {
    if (w.spawn.some((id) => nodeVan(svc, id))) for (const t of voorNiets(w, Date.now())) noteerTijdelijk(svc, t);
    svc.setSettingRaw("cluster_policy", w.beleid ?? "{}");
    if (w.naam) neemNaamMee(svc, nodeVan(svc, w.spawn[0]) ?? "", w.naam);
    for (const id of w.spawn) {
      const j = taak(svc, id), n = nodeVan(svc, id);
      if (j && ["pending", "running"].includes(j.status)) svc.db!.prepare("UPDATE cluster_jobs SET status = 'failed', error = 'gestopt', updated = ? WHERE id = ?").run(Date.now(), id);
      if (n && svc.nodes(LEVEND).some((x) => x.id === n)) createJob(svc, "remove", { nodeId: n });
    }
    zet(svc, "plaats_werk", { ...w, fase, sinds: Date.now(), fout: reden });
    // Niet morgen vanzelf nog eens hetzelfde proberen.
    zet(svc, "plaats_niet", { wat: kenmerk({ erbij: w.servers.filter((s) => !s.nodeId), weg: w.weg.map((nodeId) => ({ nodeId }) as PlanServer), los: (w.los ?? []).map((naam) => ({ naam }) as Opslagplek) }), tot: Date.now() + 7 * DAG });
  })();
  svc.event("plaats", `Aanpassen gestopt: ${reden}`, "warn");
}

const nieuwe = (svc: ClusterService, w: Werk) => svc.nodes(LEVEND).filter((n) => n.kind === "data" && w.spawn.some((id) => nodeVan(svc, id) === n.id));
/** Wijst de DNS die de eigenaar zelf bijhoudt al naar een nieuwe server? Dan mag die niet meer weg. Niet te lezen terwijl er al om gevraagd is: dan ook niet. */
async function alOver(svc: ClusterService, w: Werk) {
  if (adresVanzelf(svc)) return false;
  return (await inDns(svc, nieuwe(svc, w))) ?? !!w.adres;
}
/** Het lukt niet. Alles gaat terug, behalve als je DNS al naar de nieuwe server wijst: dan blijft alles staan, en komt het weghalen terug als advies. */
async function opgeven(svc: ClusterService, w: Werk, reden: string) {
  if (await alOver(svc, w)) {
    reden = `${reden} Je oude en je nieuwe server blijven allebei draaien, en dat kost dubbel. Voer het advies nog eens door.`;
    zet(svc, "plaats_werk", { ...w, fase: "mislukt", sinds: Date.now(), fout: reden });
    svc.event("plaats", `Aanpassen gestopt: ${reden}`, "warn");
  } else terugdraaien(svc, w, "mislukt", reden);
  bericht("Je cloud aanpassen lukte niet", reden, `mis:${w.begonnen}`);
}

/** Is de DNS die de eigenaar zelf bijhoudt aangepast, en heeft iedereen het nieuwe antwoord? Zo niet, dan vragen we het hem één keer. */
async function adresOver(svc: ClusterService, w: Werk): Promise<boolean> {
  const s = await adresStand(svc, w.weg), nu = Date.now(), a = w.adres ?? { sinds: nu, goed: null, ttl: 0 };
  const na = { sinds: a.sinds, goed: s ? (s.goed ? a.goed ?? nu : null) : a.goed, ttl: Math.max(a.ttl, s?.ttl ?? 0) };
  const eerst = !w.adres;
  if (eerst || na.goed !== a.goed || na.ttl !== a.ttl) { w.adres = na; zet(svc, "plaats_werk", w); }
  if (eerst && !na.goed) bericht("Pas nu je DNS aan", "Je cloud is klaar om een server weg te halen. Eerst moet je DNS naar de server wijzen die blijft. Bij Profiel staat precies wat je aanpast. Tot die tijd blijft alles werken.", `dns:${w.begonnen}`);
  return na.goed !== null && nu - na.goed >= adresWacht(na);
}
const adresWacht = (a: { ttl: number }) => Math.max(ADRES_MS(), Math.min(a.ttl * 1000, TTL_MAX));
/** Wat er op het scherm staat over de DNS, als de eigenaar die zelf bijhoudt en er iets te doen of te wachten is. */
async function adresBeeld(svc: ClusterService, w: Werk | null) {
  const loopt = w?.fase === "kijk" && !!w.adres && !(w.drill && w.adres.goed), domein = adresDomein(svc);
  if (adresVanzelf(svc) || !domein || !w || (BEZIG.includes(w.fase) && !loopt)) return null;
  const s = await Promise.race([adresStand(svc, loopt ? w.weg : []), new Promise<null>((r) => setTimeout(r, 4000, null).unref())]) as AdresStand | null;
  if (!loopt && !s?.erbij.length && !s?.weg.length) return null;
  return { domein, erbij: s?.erbij ?? [], weg: s?.weg ?? [], leesbaar: !!s, nodig: loopt, goed: !!s?.goed, klaar: loopt && w.adres!.goed ? w.adres!.goed + adresWacht(w.adres!) : null };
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
  // Houdt de eigenaar zijn DNS zelf bij, dan vragen we pas iets van hem als elke server die blijft op het adres van de cloud antwoordt.
  // Deze server zelf hoeft dat alleen als hij nieuw is: achter een eigen router is je eigen adres van binnenuit soms niet te bereiken.
  const nieuw = new Set(nieuwe(svc, w).map((n) => n.id));
  if (!adresVanzelf(svc)) for (const n of blijft) if ((n.id !== svc.self.id || nieuw.has(n.id)) && !(await bereikbaar(svc, n))) return "De nieuwe server heeft nog geen geldig certificaat voor je adres.";
  return null;
}

/** De back-ups die blijven. Is dat er één, dan is het loskoppelen strenger (unlinkStore). */
const overig = (svc: ClusterService, w: Werk) => svc.cfg.stores.filter((s) => !w.los!.includes(s.name));
/** Waarom er nog geen back-up los mag, of null als dat kan. */
function wachtOpLos(svc: ClusterService, w: Werk): string | null {
  if (overig(svc, w).length === 1 && svc.elders.lijst.length) return "Oude bestanden komen eerst terug op je server.";
  const d = w.drill ? taak(svc, w.drill)?.status : null;
  return d === "done" || d === "failed" ? null : "Je cloud test of alles terug te halen is uit de back-up die blijft.";
}
/** Slaagde de hersteltest voor elke back-up die blijft? Of de andere het nog doet, maakt niet uit: die gaat juist los. */
function getest(svc: ClusterService, w: Werk) {
  let r: { store: string; ok: boolean }[] = [];
  try { r = JSON.parse(taak(svc, w.drill!)?.state ?? "{}").results ?? []; } catch { /* geen uitslag */ }
  const over = overig(svc, w);
  return over.length > 0 && over.every((s) => r.some((x) => x.store === s.name && x.ok));
}

/** Eén stap verder met wat er loopt. */
async function stap(svc: ClusterService, w: Werk) {
  const naar = (fase: Fase, extra: Partial<Werk> = {}) => zet(svc, "plaats_werk", { ...w, ...extra, fase, sinds: Date.now() });
  if (w.fase === "bij") {
    const jobs = w.spawn.map((id) => taak(svc, id));
    if (jobs.some((j) => !j || j.status === "failed")) {
      const nee = jobs.map(nietBesteld).find(Boolean); if (nee) return terugdraaien(svc, w, "gestopt", nee);
      terugdraaien(svc, { ...w, nietGemaakt: true }, "mislukt", "Een nieuwe server maken lukte niet. Alles is gebleven zoals het was.");
      return bericht("Je cloud aanpassen lukte niet", "Een nieuwe server maken lukte niet. Alles is gebleven zoals het was.", `mis:${w.begonnen}`);
    }
    if (jobs.some((j) => j!.status !== "done")) return;
    svc.db!.transaction(() => { zetBeleid(svc, w.servers); if (w.naam) neemNaamMee(svc, w.naam, nodeVan(svc, w.spawn[0])); naar("kijk"); })();
    return;
  }
  if (w.fase === "kijk") {
    const oud = svc.nodes(LEVEND).filter((n) => w.weg.includes(n.id));
    if (oud.some((n) => n.kind === "data")) {
      const drill = w.drill ? taak(svc, w.drill)?.status : null, hand = !adresVanzelf(svc), a = hand ? w.adres : undefined;
      if (drill === "failed") return opgeven(svc, w, "De hersteltest van je back-up lukte niet. Daarom is er geen server weggehaald.");
      if (a && !a.goed && Date.now() - a.sinds > HAND_MAX) return opgeven(svc, w, "Je DNS is niet op tijd aangepast. Daarom is er geen server weggehaald.");
      const rest = await nogOpTeHalen(svc, svc.nodes(LEVEND).filter((n) => n.kind === "data" && !w.weg.includes(n.id))), nog = werk(svc), op = verder(w.voortgang, rest, Date.now());
      if (nog?.fase !== "kijk" || nog.begonnen !== w.begonnen) return; // intussen gestopt: dat mag dit niet terugzetten
      if (op) zet(svc, "plaats_werk", { ...w, voortgang: w.voortgang = op });
      if (!w.lang && w.voortgang?.rest && Date.now() - w.sinds > KIJK_MAX && Date.now() - w.voortgang.at < KIJK_MAX) {
        const d = dubbelStand(w, metBtw(svc)); zet(svc, "plaats_werk", { ...w, lang: w.lang = true });
        bericht("Overzetten duurt langer", `Je cloud is al langer dan een dag bezig met overzetten. Dat gaat gewoon door.${d ? ` Tot het klaar is betaal je voor twee servers. Dat kost ongeveer ${euro(d.dag)} per dag.` : " Tot het klaar is betaal je voor twee servers."}`, `lang:${w.begonnen}`);
      }
      if (a ? a.goed && Date.now() - sindsVooruit(a.goed + adresWacht(a), w.voortgang) > KIJK_MAX : Date.now() - sindsVooruit(w.sinds, w.voortgang) > KIJK_MAX) return opgeven(svc, w, "Het overzetten kwam een dag lang niet verder. Daarom is er geen server weggehaald.");
      if (svc.dnsDirty || (!hand && Date.now() - w.sinds < ADRES_MS()) || await wachtOp(svc, w)) return;
      // Ook vlak voor het weghalen nog eens: wie zijn DNS intussen terugzette, houdt zijn server.
      if (hand && !await adresOver(svc, w)) return;
      if (!w.drill) return zet(svc, "plaats_werk", { ...w, drill: createJob(svc, "drill", { vers: true }) });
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
  if (w.fase === "los") {
    const nog = svc.cfg.stores.filter((s) => w.los!.includes(s.name));
    if (nog.length) {
      const mis = (reden: string) => { naar("mislukt", { fout: reden }); return bericht("Je cloud aanpassen is niet helemaal gelukt", reden, `mis:${w.begonnen}`); };
      if (Date.now() - w.sinds > KIJK_MAX) return mis("Een deel van je back-ups loskoppelen lukte niet op tijd. Wat nog gekoppeld is, blijft gewoon werken.");
      if (overig(svc, w).length === 1 && svc.elders.lijst.length) { svc.verdeelNu(); return; }
      if (!w.drill) return zet(svc, "plaats_werk", { ...w, drill: createJob(svc, "drill", { vers: true }) });
      if (wachtOpLos(svc, w)) return;
      if (!getest(svc, w)) return mis("De hersteltest van de back-up die blijft lukte niet. Daarom gebruikt je cloud alle back-ups nog.");
      const s = nog[0], bewaard = lees<Los[]>(svc, "plaats_los") ?? [];
      // Eén keer vastleggen, en dan pas de volgende ronde los: elke wijziging moet eerst in de back-up staan die blijft.
      if (!bewaard.some((x) => x.sinds >= w.begonnen && x.store.name === s.name)) return zet(svc, "plaats_los", [...bewaard.filter((x) => x.store.name !== s.name), { sinds: Date.now(), store: s, kost: opslagKost(svc, [s.name]) }]);
      await svc.unlinkStore(s.name, overig(svc, w).length === 1 ? 1 : 2); // lukt het nu niet, dan de volgende ronde weer
      return;
    }
    return klaar(svc, w, naar);
  }
  const jobs = (w.remove ?? []).map((id) => taak(svc, id)?.status);
  if (jobs.some((s) => s === "failed")) {
    const reden = "Een oude server weghalen lukte niet. Hij kan nog geld kosten. Kijk bij Servers.";
    naar("mislukt", { fout: reden });
    return bericht("Je cloud aanpassen is niet helemaal gelukt", reden, `mis:${w.begonnen}`);
  }
  if (jobs.some((s) => s !== "done")) return;
  for (const t of dubbelBetaald(w, Date.now())) noteerTijdelijk(svc, t);
  if (w.los?.length) return naar("los");
  klaar(svc, w, naar);
}
function klaar(svc: ClusterService, w: Werk, naar: (fase: Fase) => void) {
  naar("klaar");
  if (w.kleiner) {
    svc.event("plaats", "De server is kleiner");
    return bericht("Je server is kleiner", `Alles draait nu op de kleinere server. Je hele cloud kost nu ongeveer ${euro(w.alles ?? w.bedrag)} per maand. Terugdraaien kan nog ${TERUG_DAGEN} dagen bij Profiel, zolang alles op de oude maat past.`, `klaar:${w.begonnen}`);
  }
  if (w.groter) {
    svc.event("plaats", "De server is groter");
    const schijf = w.vanzelf ? w.servers.find((s) => !s.nodeId)?.schijf : undefined; if (schijf) zet(svc, "plaats_gegroeid", { schijf });
    if (w.alles) return bericht("Je server is groter", `Alles draait nu op de grotere server. Je hele cloud kost nu ongeveer ${euro(w.alles)} per maand. Terugdraaien kan nog ${TERUG_DAGEN} dagen bij Profiel, zolang alles op de oude maat past.`, `klaar:${w.begonnen}`);
    return bericht("Je server is groter", `Alles draait nu op de grotere server, voor ongeveer ${euro(w.bedrag)} per maand. Terugdraaien kan nog ${TERUG_DAGEN} dagen bij Profiel, zolang alles op de oude maat past.`, `klaar:${w.begonnen}`);
  }
  svc.event("plaats", "Je cloud past weer bij je profiel");
  bericht("Je cloud is aangepast", `Alles draait nu op de plek die bij je profiel past, voor ongeveer ${euro(w.bedrag)} per maand.${w.los?.length ? " De losgekoppelde back-ups kosten nog geld tot je ze bij de aanbieder weggooit." : ""}${!adresVanzelf(svc) && !w.adres && nieuwe(svc, w).length ? " Zet het adres van je nieuwe server nog in je DNS. Bij Profiel staat welk." : ""}`, `klaar:${w.begonnen}`);
}

const omschrijf = (p: Plan) => [
  ...p.erbij.map((s) => (s.kind === "data" ? `Erbij: een server in ${s.stad} bij ${s.naam}.` : `Erbij: een scheidsrechter in ${s.stad} bij ${s.naam}.`)),
  ...p.weg.map((s) => (s.kind === "data" ? `Weg: een server in ${s.stad} bij ${s.naam}.` : `Weg: de scheidsrechter in ${s.stad} bij ${s.naam}.`)),
  ...p.los.map((s) => `Niet meer gebruiken: een back-up bij ${s.bedrijf}.`),
  ...p.weer.map((s) => `Weer gebruiken: je back-up bij ${s.bedrijf}.`),
  `Je cloud kost dan ongeveer ${euro(p.bedrag)} per maand, nu ${euro(p.nu)}.`,
  ...(p.eenmalig ? [`Eenmalig komt er ongeveer ${euro(p.eenmalig)} bij, omdat oude en nieuwe servers even naast elkaar draaien.`] : []),
].join(" ");

let bekeken = 0;
/** Opnieuw afwegen, en melden of doen wat daaruit komt. */
async function afwegen(svc: ClusterService, v: Voorkeur, now: number) {
  const b = await beeld(svc, TOON), plan = await maakPlan(svc, v, b);
  if (!plan || !svc.raft.isLeader()) return;
  const wat = kenmerk(plan), vooraf = lees<{ wat: string; op: number }>(svc, "plaats_vooraf"), g = grensNu(svc);
  // Hierover kreeg hij al bericht (vraagGrens). Het advies zelf staat bij Profiel.
  if (v.zelf && !g.bevestigd && plan.vanzelf === waaromNietUitgeven(g, { straks: null })) { if (vooraf) zet(svc, "plaats_vooraf", null); return; }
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

/** Wie zijn cloud zelf liet verhuizen, hoort één keer dat dit nu wacht op zijn ja. Zijn schakelaar blijft staan: na het bevestigen gaat het weer vanzelf. */
function vraagGrens(svc: ClusterService, now: number) {
  if (svc.getSetting(GEVRAAGD) || !voorkeur(svc)?.zelf || grensNu(svc).bevestigd || runtime.featureMissing(GRENS_FEATURE)) return;
  svc.setSettingRaw(GEVRAAGD, String(now));
  meld(OWNER_ID, "kosten.grens", { eigen: true, titel: "Bevestig je grens per maand", link: "instellingen/kosten", sleutel: `kosten:grens:${now}`,
    tekst: "Je cloud past je servers pas weer zelf aan als je bij Kosten je grens per maand bevestigt. Dat hoeft maar één keer. Daarna werkt het zoals je het had ingesteld. Een verhuizing die al loopt, wordt gewoon afgemaakt. Oude bestanden verplaatsen, back-ups maken en een kapotte server vervangen gaan door zoals altijd." }, now);
}

/** Op de leider, elke paar seconden: verder met wat er loopt, en een paar keer per dag opnieuw afwegen. */
export async function profielRonde(svc: ClusterService, now = Date.now()) {
  vraagGrens(svc, now);
  const w = bezig(svc);
  if (w) return stap(svc, w);
  if (lees<Los[]>(svc, "plaats_los")?.some((x) => now - x.sinds > TERUG_DAGEN * DAG)) zet(svc, "plaats_los", lees<Los[]>(svc, "plaats_los")!.filter((x) => now - x.sinds <= TERUG_DAGEN * DAG));
  const v = metGrens(svc);
  if (!v || now - bekeken < 6 * UUR && (lees<{ op: number }>(svc, "plaats_vooraf")?.op ?? Infinity) > now) return;
  if (svc.getSetting("cluster_mode") === "sleeping" || svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) return;
  bekeken = now;
  await afwegen(svc, v, now);
}
/** Alleen voor tests: bij de volgende ronde meteen opnieuw afwegen. */
export const opnieuwAfwegen = () => { bekeken = 0; };

// ───────── Routes ─────────

const trap = (id: (typeof TREDEN)[number]["id"]) => integer(0, TREDEN.find((t) => t.id === id)!.opties.length - 1);
/** Per criterium hoe zwaar het telt (toets/eisen.ts). */
export const EISEN = { type: "object", additionalProperties: { type: "integer", minimum: 0, maximum: WEGINGEN.length - 1 }, propertyNames: { pattern: "^[a-z0-9-]{1,40}$" }, maxProperties: 50 };
const KEUZE = object({ profiel: { type: "string", enum: PROFIEL_IDS }, uitval: trap("uitval"), beslist: trap("beslist"), kopie: trap("kopie"), eigendom: trap("eigendom"), prijs: trap("prijs"), rust: trap("rust"), backup: trap("backup"), opslag: trap("opslag"), kracht: trap("kracht"), ruimte: trap("ruimte"), kleiner: trap("kleiner"),
  max: { type: ["number", "null"], minimum: 1, maximum: 100_000 }, zelf: { type: "boolean" }, eisen: EISEN, bevestig: { type: "boolean" },
  bijwerken: object({ wacht: { type: "integer" }, proef: { type: "integer" }, rust: { type: "integer" }, alleen: { type: "integer" } }) }, ["profiel", "uitval", "eigendom", "prijs", "rust", "backup", "max", "zelf"]);
const WELKE = { type: "object", additionalProperties: { type: "string", enum: KEUZES }, propertyNames: { pattern: "^[a-z0-9-]{1,40}$" }, maxProperties: 50 };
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
  const ingevuld = (svc: ClusterService, p: (typeof PROFIELEN)[number]): Voorkeur => { const nu = voorkeur(svc); return { profiel: p.id, ...p.v, eisen: {}, max: grensNu(svc).bedrag, zelf: nu?.zelf ?? false }; };

  app.get(pad, async () => {
    const svc = kern();
    if (!svc?.db) return { enabled: false };
    if (Object.values(svc.cfg.providers).some((p) => p.api)) return { enabled: false, beheerd: true };
    const b = await beeld(svc, TOON), v = metGrens(svc), w = werk(svc), vooraf = lees<{ wat: string; op: number }>(svc, "plaats_vooraf");
    const plan = v ? await maakPlan(svc, v, b) : null, eigen = eigenKopie(), t = w && await terugNu(svc, w, b, TOON), kosten = await cloudBedrag();
    return {
      enabled: true, voorkeur: v, later: nogNietGekozen(svc), treden: TREDEN, wegingen: WEGINGEN, criteria: KIESBAAR.map((id) => ({ id, naam: CRITERIUM[id].naam, waarom: CRITERIUM[id].waarom })), eisen: v ? eisenVan(v) : null, max: grensNu(svc).bedrag, grens: grensNu(svc),
      kostenBedrag: kosten.bedrag, kostenBtw: kosten.btw,
      profielen: PROFIELEN.map((p) => { const x = weegAlles(svc, ingevuld(svc, p), b); return { id: p.id, naam: p.naam, uitleg: p.uitleg, aanrader: !!p.aanrader, v: p.v, eisen: standaardEisen(p.id, p.v.eigendom), bijwerken: PAST_BIJ[p.id], onderhoud: p.id === "veilig" ? "ingrepen" : "regel", bedrag: x?.bedrag ?? null, gehaald: !!x?.gehaald, kort: x ? inHetKort(x.servers, aantalKopieen(svc, x), p.v.beslist === 1, p.v.beslist === 2) : null }; }),
      bijwerken: (() => { const u = updatePlan(svc); return { wacht: u.wacht, proef: u.proef, rust: u.rust, alleen: u.alleen, extra: u.extra }; })(),
      bijwerkenLater: !lees<{ bijwerken?: number }>(svc, "plaats_voorkeur")?.bijwerken,
      onderhoud: { stand: onderhoudStand(svc), eigen: onderhoudGekozen(svc) !== null, vanProfiel: uitProfiel(svc) },
      plan: plan && { ...plan, wat: kenmerk(plan) }, straks: straks(svc, plan, eigen.thuis, v?.beslist), gevolgen: v && plan ? gevolgen(v, plan.servers, regels(svc, v, plan, eigen), { servers: b.staat, regels: regels(svc, null, undefined, eigen) }) : null,
      vooraf: vooraf && plan && vooraf.wat === kenmerk(plan) ? vooraf.op : null,
      werk: w && { fase: w.fase, sinds: w.sinds, begonnen: w.begonnen, vanzelf: w.vanzelf, groter: !!w.groter, fout: w.fout ?? null, rest: w.fase === "kijk" ? w.voortgang?.rest ?? null : null, dubbel: ["kijk", "weg"].includes(w.fase) ? dubbelStand(w, metBtw(svc)) : null, wacht: w.fase === "kijk" ? await wachtOp(svc, w) : w.fase === "los" ? wachtOpLos(svc, w) : null },
      terug: !!t, terugNiet: t?.niet ?? null, terugOver: t?.over ?? null,
      losgekoppeld: losNu(svc).map((x) => { const id = opslagBij(x.store), a = id ? getAdapter(id) : undefined; return { bedrijf: a?.name ?? (x.store.eigen ? `Eigen machine ${x.store.eigen}` : x.store.name), naam: x.store.eigen ? x.store.name : x.store.bucket ?? x.store.name, url: a?.signupUrl ?? null }; }),
      verdeling: svc.verdeling, ruimte: leesVanzelf(svc)?.stand ?? null, aanbieders: aanbieders(svc),
      adresVanzelf: adresVanzelf(svc), adres: await adresBeeld(svc, w), sleutels: new Set(b.lijst.map((k) => k.provider)).size, prijzen: prijsStand(svc),
    };
  });

  /** Wat een keuze zou betekenen, zonder iets te bewaren. */
  app.post<{ Body: Voorkeur & { aanbieders?: Keuzes } }>(`${pad}/voorbeeld`, { schema: { body: { ...KEUZE, properties: { ...KEUZE.properties, aanbieders: WELKE } } } }, async (req) => {
    const svc = nodig(), { aanbieders: mag, ...keuze } = req.body;
    const v = schoon({ ...keuze, profiel: profielId(keuze.profiel), beslist: req.body.beslist ?? 0, kopie: req.body.kopie ?? 2, opslag: req.body.opslag ?? 0, kracht: req.body.kracht ?? 0, ruimte: req.body.ruimte ?? 0, kleiner: req.body.kleiner ?? 0 }), b = await beeld(svc, TOON, mag), plan = await maakPlan(svc, v, b);
    const eigen = eigenKopie();
    return { plan, straks: straks(svc, plan, eigen.thuis, v.beslist), kort: plan && inHetKort(plan.servers, aantalKopieen(svc, plan), v.beslist === 1, v.beslist === 2), gevolgen: plan && gevolgen(v, plan.servers, regels(svc, v, plan, eigen), { servers: b.staat, regels: regels(svc, null, undefined, eigen) }) };
  });

  app.put<{ Body: Voorkeur & { bevestig?: boolean; bijwerken?: { wacht: number; proef: number; rust: number; alleen: number } } }>(pad, { schema: { body: KEUZE } }, async (req) => {
    const svc = nodig(), oud = voorkeur(svc), g = grensNu(svc), { bevestig = false, ...body } = req.body, profiel = profielId(req.body.profiel), v = schoon({ ...body, profiel, eisen: req.body.eisen ?? (oud?.profiel === profiel ? oud.eisen : {}), beslist: req.body.beslist ?? oud?.beslist ?? 0, kopie: req.body.kopie ?? oud?.kopie ?? 2, opslag: req.body.opslag ?? oud?.opslag ?? 0, kracht: req.body.kracht ?? oud?.kracht ?? 0, ruimte: req.body.ruimte ?? oud?.ruimte ?? 0, kleiner: req.body.kleiner ?? oud?.kleiner ?? 0 });
    if (v.beslist && runtime.featureMissing(v.beslist === 2 ? OPSLAG_FEATURE : TELEFOON_FEATURE)) throw fout(409, "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.");
    if (v.zelf && v.max === null) throw fout(400, "Vul eerst in wat je cloud hooguit mag kosten. Zonder grens doet hij niets vanzelf.");
    if (bezig(svc)) throw fout(409, "Je cloud is al aan het verhuizen.");
    svc.db!.transaction(() => {
      if (v.kracht && !svc.getSetting("plaats_basis")) svc.setSettingRaw("plaats_basis", String(ramNu()));
      // Wie alleen een ander profiel kiest, zegt niets over zijn grens: die blijft zoals hij was, en ook of hij is bevestigd.
      const zelfde = v.max === g.bedrag && !bevestig;
      const diep = archiefBijKeuze(svc, v.opslag); if (diep !== null) svc.setSettingRaw(ARCHIEF, diep);
      const bij = req.body.bijwerken, merk = bij || lees<{ bijwerken?: unknown }>(svc, "plaats_voorkeur")?.bijwerken ? { bijwerken: 1 } : {};
      const { bijwerken: _bij, ...bewaard } = zonderLater(svc, zelfde && oud ? { ...v, max: oud.max } : v) as Voorkeur & { bijwerken?: unknown };
      zet(svc, "plaats_voorkeur", { ...bewaard, ...merk });
      if (bij) {
        const nieuw = wijzigUpdate(updatePlan(svc), { wacht: bij.wacht, proef: bij.proef, rust: bij.rust, alleen: bij.alleen });
        if (typeof nieuw === "string") throw fout(400, nieuw);
        zet(svc, "update_plan", nieuw);
      }
      if (!zelfde) for (const [k, x] of Object.entries(kiesGrens((key) => svc.getSetting(key), v.max, bevestig))) svc.setSettingRaw(k, x);
      zet(svc, "cluster_policy", { ...(lees<Partial<Policy>>(svc, "cluster_policy") ?? {}), ...BACKUP[v.backup] });
      for (const k of ["plaats_vooraf", "plaats_niet", "plaats_gemeld"]) zet(svc, k, null);
    })();
    nuOveral(svc);
    svc.event("plaats", "Je profiel is gewijzigd");
    // Wie zelf kiest ziet het advies meteen op het scherm; daar hoeft geen melding over. Vanzelf doen wordt wel eerst aangekondigd.
    bekeken = v.zelf ? 0 : Date.now();
    return { ok: true };
  });

  /** Welke aanbieders je wilt. Er verhuist niets: het advies houdt er rekening mee, en doorvoeren doet de eigenaar. */
  app.put<{ Body: { aanbieders: Keuzes } }>(`${pad}/aanbieders`, { schema: { body: object({ aanbieders: WELKE }, ["aanbieders"]) } }, async (req) => {
    const svc = nodig(), kan = new Map(aanbieders(svc).map((a) => [a.id, a]));
    if (bezig(svc)) throw fout(409, "Je cloud is al aan het verhuizen.");
    // Wat iemand eerder koos voor een aanbieder die hier nu niet staat, blijft bewaard.
    const nieuw = { ...leesKeuzes(svc) };
    for (const [id, k] of Object.entries(req.body.aanbieders)) {
      const a = kan.get(id);
      if (!a || (k === "servers" && !a.kanServers) || (k === "opslag" && !a.kanOpslag)) throw fout(400, "Deze keuze kan niet bij deze aanbieder.");
      if (k === "alles") delete nieuw[id]; else nieuw[id] = k;
    }
    svc.db!.transaction(() => {
      zet(svc, AANBIEDERS_INST, nieuw);
      for (const x of ["plaats_vooraf", "plaats_niet", "plaats_gemeld"]) zet(svc, x, null);
    })();
    svc.event("plaats", "Je keuze van aanbieders is gewijzigd");
    bekeken = Date.now(); // het nieuwe advies staat meteen op het scherm
    return { ok: true };
  });

  /** Het advies uitvoeren dat op het scherm stond. Is het intussen anders of duurder, dan eerst opnieuw bekijken. */
  app.post<{ Body: { wat: string; bedrag: number } }>(`${pad}/doen`, { schema: { body: object({ wat: string(2000), bedrag: { type: "number" } }, ["wat", "bedrag"]) } }, async (req) => {
    const svc = nodig(), v = metGrens(svc);
    if (!v) throw fout(400, "Kies eerst een profiel.");
    const b = await beeld(svc, VERS), plan = await maakPlan(svc, v, b);
    if (!plan || !kenmerk(plan) || kenmerk(plan) !== req.body.wat || plan.bedrag > req.body.bedrag + 0.5) throw fout(409, "Het advies is net veranderd. Bekijk het nog eens.");
    magBeginnen(svc);
    await koppelWeer(svc, plan.weer.map((s) => s.naam), true);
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
    if (w.fase === "los") throw fout(409, "Je back-ups worden al losgekoppeld. Terugdraaien kan zodra het klaar is.");
    if (w.fase === "weg") throw fout(409, "De oude servers worden al weggehaald. Stoppen kan niet meer; terugdraaien kan zodra het klaar is.");
    if (await alOver(svc, w)) throw fout(409, `Je DNS wijst al naar je nieuwe server. Zet hem eerst terug naar ${svc.nodes(LEVEND).filter((n) => w.weg.includes(n.id) && n.ipv4).map((n) => n.ipv4).join(" en ")}, en stop daarna.`);
    terugdraaien(svc, w, "gestopt", ZELF_GESTOPT);
    return { ok: true };
  });

  /** De eigenaar paste zijn DNS aan en wil niet op de volgende ronde wachten. */
  app.post(`${pad}/adres`, async () => {
    const svc = nodig(), w = bezig(svc), s = await adresStand(svc, w?.weg ?? [], true);
    return { goed: !!s?.goed, leesbaar: !!s };
  });

  /** Terug naar de servers van vóór de laatste aanpassing. Daarna doet je cloud dat niet meer vanzelf, anders zou hij meteen weer heen gaan: groter worden (groeikeuze.ts), of anders het profiel volgen. */
  app.post(`${pad}/terug`, async () => {
    const svc = nodig(), w = werk(svc);
    if (!w) throw fout(409, "Er is niets om terug te draaien.");
    const b = await beeld(svc, VERS), t = await terugNu(svc, w, b, VERS);
    if (!t) throw fout(409, "Er is niets om terug te draaien.");
    if (t.niet) throw fout(409, t.niet);
    // De back-ups van toen weer erbij. Je cloud vult zelf aan wat ze intussen misten.
    magBeginnen(svc);
    await koppelWeer(svc, w.los ?? [], false);
    begin(svc, t, b.staat, false, voorkeur(svc));
    const v = voorkeur(svc);
    if (w.kleiner) { if (leesKrimp(svc).stand === "vanzelf") zetKrimp(svc, "vraag"); }
    else if (w.groter) { if (leesGroei(svc).stand === "vanzelf") zetGroei(svc, "vraag"); }
    else if (v) zet(svc, "plaats_voorkeur", { ...v, zelf: false });
    return { ok: true };
  });
}
