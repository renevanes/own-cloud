/**
 * De eigen prijslijst van je cloud: wat elke server en elke soort opslag kost bij de aanbieders waar hij een sleutel van heeft. De leider
 * kijkt hem vanzelf na (standaard elke dag) en bewaart hem in de database, zodat Profiel, Kosten en Opslag en kosten nooit op een
 * aanbieder hoeven te wachten. Verandert er een prijs, dan staat dat in prijs_wijzigingen; is het iets wat je gebruikt, dan hoor je het.
 *
 * Geld uitgeven op een oude prijs doet je cloud niet: vlak voor een advies wordt uitgevoerd vraagt profiel.ts om een verse lijst.
 *
 * Instelling: prijzen_uren (hoe vaak nakijken). Een aanbieder die namens jou de cloud beheert (`api`) doet niet mee.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { prijzenDagen } from "../bewaren.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { metRecht } from "../rollen/index.js";
import { getAdapter } from "./adapters.js";
import type { OpslagPrijzen, SizeOption } from "./adapters/types.js";
import { euro, r2, serverPrice, storeOfferId } from "./costs.js";
import { isNotLeader } from "./fence.js";
import { aanbieder, vastePrijs, wisOpslagPrijzen, zetOpslagPrijzen } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { SCALEWAY_ADRES, scalewaySchijf, vastOphalen, vastVerkeer, type Verkeer } from "./tarieven.js";

registreerSoort({ id: "kosten.prijs", onderdeel: "cloud", naam: "Een prijs is veranderd", uitleg: "Een aanbieder vraagt voortaan meer of minder voor iets wat je cloud gebruikt.", standaard: { telefoon: false, computer: false, belang: "stil" }, eigenaar: true,
  doen: ["Je hoeft niets te doen. Je cloud rekent al met de nieuwe prijs.", "Wil je iets anders? Bij Profiel zie je of er een voordeligere plek is."], knop: "Naar Prijzen" });

const UUR = 3600e3, DAG = 24 * UUR, LEVEND = "status IN ('provisioning','syncing','ready')";
export const UREN = [6, 24, 168];
/** Zo oud mag een prijs zijn om op een scherm te staan. Ouder dan dit telt als onbekend. */
export const TOON = 30 * DAG;
/** Lukte het niet, dan zo lang wachten voor de volgende keer. */
const NA_FOUT = UUR;

/**
 * Wat een server kost bovenop de prijs van het formaat, in euro per maand: vast adres en schijf van 25 GB. Alleen waar de aanbieder
 * dat apart rekent en de adapter het niet zelf opzoekt (fetchBij). Scaleway: tarieven.ts, nagekeken 29-12-2026. De rest 24-12-2026:
 * Hetzner € 0,50; OVHcloud € 0,0027 per uur voor het adres.
 */
const erBij = (id: string, nu = Date.now()) => ({ scaleway: SCALEWAY_ADRES + 25 * scalewaySchijf(nu), hetzner: 0.5, ovh: 0.0027 * 730 })[id] ?? 0;

/** `verkeer`: wat verkeer naar buiten kost, als de aanbieder dat doorgeeft. `netto`: Hetzner zonder btw; een lijst van vóór 29-12-2026 was met. */
export interface Lijst { at: number; sizes: SizeOption[]; schijf: Record<string, number>; bij: number; verkeer?: { gb: number; vrij: Record<string, number> } | null; netto?: true }
type Inhoud = Omit<Lijst, "at"> | OpslagPrijzen;
type Soort = "servers" | "opslag";
interface Rij { aanbieder: string; regio: string; soort: Soort; nagekeken: number; gevraagd: number; fout: "sleutel" | "weg" | null; inhoud: string }
interface Bron { id: string; regio: string; soort: Soort }

const rij = (svc: ClusterService, b: Bron) => svc.db?.prepare("SELECT * FROM prijslijsten WHERE aanbieder = ? AND regio = ? AND soort = ?").get(b.id, b.regio, b.soort) as Rij | undefined;
const alle = (svc: ClusterService) => (svc.db?.prepare("SELECT * FROM prijslijsten").all() ?? []) as Rij[];
const uit = (r: Rij): Lijst => ({ at: r.nagekeken, ...(JSON.parse(r.inhoud) as Omit<Lijst, "at">) });

export function prijzenUren(svc: ClusterService) {
  const n = Number(svc.getSetting("prijzen_uren"));
  return UREN.includes(n) ? n : 24;
}

/** Welke lijsten bij deze cloud horen: elke plek waar hij een server kan maken, en de opslag die hij gebruikt of kan gebruiken. */
function bronnen(svc: ClusterService): Bron[] {
  const eigen = Object.entries(svc.cfg.providers).filter(([, velden]) => !velden.api).map(([id]) => id);
  if (eigen.length < Object.keys(svc.cfg.providers).length) return []; // de aanbieder beheert deze cloud
  const opslag = new Set([...eigen, ...svc.cfg.stores.map((s) => aanbieder(s))]);
  return [
    // Een locatie die uit staat telt alleen nog mee voor wat er al staat.
    ...eigen.flatMap((id) => (getAdapter(id)?.servers?.regions ?? []).filter((r) => !r.uit || svc.nodes(LEVEND).some((n) => n.provider === id && n.region === r.id)).map((r) => ({ id, regio: r.id, soort: "servers" as const }))),
    ...[...opslag].flatMap((id) => { const s = id ? getAdapter(id)?.storage : undefined; return s?.fetchPrijzen ? s.regions.map((r) => ({ id: id!, regio: r.id, soort: "opslag" as const })) : []; }),
  ];
}

// ───────── Ophalen en bewaren ─────────

/** Zo ver mag een gevonden prijs voor opslag van de vaste prijs af liggen. Verder weg betekent dat we de prijslijst verkeerd lezen. */
const KLOPT = 4;
async function haalOpslag(b: Bron): Promise<OpslagPrijzen> {
  const s = getAdapter(b.id)!.storage!, p = await s.fetchPrijzen!(b.regio), vast = { gewoon: s.pricePerGbMonth ?? null, zuinig: vastePrijs(b.id, "zuinig"), archief: vastePrijs(b.id, "archief"), verkeer: vastVerkeer("opslag", b.id)?.gb ?? null, ophalen: vastOphalen(b.id) };
  const goed = Object.fromEntries((["gewoon", "zuinig", "archief", "verkeer", "ophalen"] as const).filter((l) => p[l] && (vast[l] === null || (p[l]! < vast[l]! * KLOPT && p[l]! > vast[l]! / KLOPT))).map((l) => [l, p[l]!]));
  if (!Object.keys(goed).length) throw new Error("leeg");
  return goed;
}
/** `stil`: de eigenaar veranderde zelf iets, dus een prijs die weg is hoort weg te zijn. */
async function haalServers(svc: ClusterService, b: Bron, oud: Rij | undefined, stil: boolean): Promise<Omit<Lijst, "at">> {
  const s = getAdapter(b.id)!.servers!, velden = svc.cfg.providers[b.id] as Record<string, string>;
  const [sizes, schijf, bij, verkeer] = await Promise.all([s.fetchSizes(velden, b.regio), s.schijf?.inbegrepen?.(velden, b.regio).catch(() => null), s.fetchBij?.(velden, b.regio).catch(() => null), s.fetchVerkeer?.(velden, b.regio).catch(() => null)]);
  // Een prijslijst die even weg is geeft formaten zonder prijs. Dan is wat we al hadden beter.
  if (!stil && oud?.nagekeken && sizes.every((x) => x.monthly === null) && uit(oud).sizes.some((x) => x.monthly !== null)) throw new Error("leeg");
  const los = bij ?? erBij(b.id);
  // In een eigen prijs zit alles al; `los` komt er overal weer bij.
  return { sizes: sizes.map(({ alles, ...x }) => (alles ? { ...x, monthly: Math.max(0, x.monthly! - los) } : x)), schijf: schijf ?? {}, bij: los, netto: true, ...(verkeer ? { verkeer } : {}) };
}

/** Prijzen naast elkaar om te vergelijken: per formaat, of per 100 GB opslag (per GB is het een fractie van een cent). */
function vergelijkbaar(soort: Soort, i: Inhoud): Map<string, number> {
  return soort === "servers" ? new Map((i as Lijst).sizes.filter((s) => s.monthly !== null).map((s) => [s.size, r2(s.monthly!)]))
    : new Map(Object.entries(i as OpslagPrijzen).map(([l, p]) => [l, r2(p! * 100)]));
}
interface Verschil { wat: string; oud: number; nieuw: number }

function bewaar(svc: ClusterService, b: Bron, nu: number, r: { inhoud: Inhoud } | { fout: "sleutel" | "weg" }, stil = false): Verschil[] {
  if (!svc.db) return [];
  const oud = rij(svc, b), anders: Verschil[] = [];
  // Een lijst van Hetzner van voor de overstap naar bedragen zonder btw: dat verschil is geen andere prijs.
  if (oud && b.id === "hetzner" && b.soort === "servers" && !(JSON.parse(oud.inhoud) as Partial<Lijst>).netto) stil = true;
  if (!stil && "inhoud" in r && oud?.nagekeken) {
    const was = vergelijkbaar(b.soort, JSON.parse(oud.inhoud) as Inhoud);
    for (const [wat, nieuw] of vergelijkbaar(b.soort, r.inhoud)) if (was.has(wat) && was.get(wat) !== nieuw) anders.push({ wat, oud: was.get(wat)!, nieuw });
  }
  svc.db.transaction(() => {
    svc.db!.prepare("INSERT OR REPLACE INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)")
      .run(b.id, b.regio, b.soort, "inhoud" in r ? nu : oud?.nagekeken ?? 0, nu, "fout" in r ? r.fout : null, "inhoud" in r ? JSON.stringify(r.inhoud) : oud?.inhoud ?? "{}");
    const zet = svc.db!.prepare("INSERT INTO prijs_wijzigingen (at, aanbieder, regio, soort, wat, oud, nieuw) VALUES (?,?,?,?,?,?,?)");
    for (const x of anders) zet.run(nu, b.id, b.regio, b.soort, x.wat, x.oud, x.nieuw);
  })();
  return anders;
}

/** Hele zinnen: zo kan de melding ook in het Engels (taal/LEESMIJ.md). */
const ZIN: Record<string, (plek: string, nu: string, was: string) => string> = {
  server: (plek, nu, was) => `Je server in ${plek} kost nu ${nu} per maand. Dat was ${was}.`,
  gewoon: (plek, nu, was) => `100 GB gewone opslag in ${plek} kost nu ${nu} per maand. Dat was ${was}.`,
  zuinig: (plek, nu, was) => `100 GB goedkope opslag in ${plek} kost nu ${nu} per maand. Dat was ${was}.`,
  archief: (plek, nu, was) => `100 GB in het archief in ${plek} kost nu ${nu} per maand. Dat was ${was}.`,
  verkeer: (plek, nu, was) => `100 GB verkeer uit je opslag in ${plek} kost nu ${nu}. Dat was ${was}.`,
  ophalen: (plek, nu, was) => `100 GB uit het archief halen in ${plek} kost nu ${nu}. Dat was ${was}.`,
};
/** Alleen wat je gebruikt is een bericht waard. De rest staat op het scherm Prijzen. */
function vertel(svc: ClusterService, b: Bron, anders: Verschil[], nu: number) {
  const a = getAdapter(b.id)!, servers = b.soort === "servers", plek = servers ? a.servers!.regions.find((r) => r.id === b.regio)?.city : a.storage!.regions.find((r) => r.id === b.regio)?.label;
  const gebruikt = (wat: string) => (servers ? svc.nodes(LEVEND).some((n) => n.provider === b.id && n.region === b.regio && n.size === wat)
    : svc.opslagMaten?.some((m) => (m.bytes ?? 0) > 0 && svc.cfg.stores.some((s) => s.name === m.name && aanbieder(s) === b.id && s.region === b.regio)));
  const tekst = anders.filter((x) => gebruikt(x.wat)).map((x) => ZIN[servers ? "server" : x.wat](plek ?? b.regio, euro(x.nieuw), euro(x.oud)));
  if (tekst.length) for (const wie of metRecht("kosten")) meld(wie, "kosten.prijs", { eigen: true, titel: `Andere prijs bij ${a.name}`, tekst: tekst.join(" "), link: "instellingen/prijzen", sleutel: `prijs:${b.id}:${b.regio}:${b.soort}:${nu}` });
}

const loopt = new Map<string, Promise<Inhoud | null>>();
/** Nu vragen en bewaren. null: het lukte niet, en wat we hadden blijft staan. Twee vragen tegelijk om dezelfde lijst worden er één. */
function haal(svc: ClusterService, b: Bron, nu: number, stil = false): Promise<Inhoud | null> {
  const key = `${b.id}/${b.regio}/${b.soort}`, al = loopt.get(key);
  if (al) return al;
  const p = (async () => {
    let r: { inhoud: Inhoud } | { fout: "sleutel" | "weg" };
    try { r = { inhoud: b.soort === "opslag" ? await haalOpslag(b) : await haalServers(svc, b, rij(svc, b), stil) }; } catch (e) { r = { fout: /\b40[13]\b|sleutel|authentic|unauthorized|forbidden/i.test((e as Error).message) ? "sleutel" : "weg" }; }
    if ("inhoud" in r && b.soort === "opslag") zetOpslagPrijzen(b.id, b.regio, r.inhoud as OpslagPrijzen);
    // Net geen leider meer: de nieuwe kijkt ze zelf na.
    try { const anders = bewaar(svc, b, nu, r, stil); if (anders.length) vertel(svc, b, anders, nu); } catch (e) { if (!isNotLeader(e)) throw e; }
    return "inhoud" in r ? r.inhoud : null;
  })().finally(() => loopt.delete(key));
  loopt.set(key, p);
  return p;
}

/** De formaten en prijzen van één plek: uit de eigen lijst, of eerst nog opgehaald als die ouder is dan `maxOud`. null = onbekend. */
export async function lijst(svc: ClusterService, id: string, regio: string, maxOud: number, nu = Date.now()): Promise<Lijst | null> {
  const b: Bron = { id, regio, soort: "servers" }, r = rij(svc, b);
  if (r?.nagekeken && nu - r.nagekeken < maxOud) return uit(r);
  if (r?.fout && nu - r.gevraagd < 60_000) return null;
  const n = await haal(svc, b, nu) as Omit<Lijst, "at"> | null;
  return n && { at: nu, ...n };
}

/** Wanneer deze prijslijst gelezen is; 0 = nooit. Zonder plek telt de oudste. */
export const gelezenOp = (svc: ClusterService, id: string, regio: string | null, soort: Soort): number => { const t = (svc.db ? alle(svc) : []).filter((r) => r.aanbieder === id && r.soort === soort && (regio === null || r.regio === regio)).map((r) => r.nagekeken); return t.length ? Math.min(...t) : 0; };
/** Alle prijslijsten voor servers die je cloud van deze aanbieder heeft, zonder iets op te halen. */
export const lijstenVan = (svc: ClusterService, id: string): Lijst[] => (svc.db ? alle(svc) : []).filter((r) => r.aanbieder === id && r.soort === "servers" && r.nagekeken).map(uit);
/** Wat 100 GB gewone opslag hier per maand kost, op de goedkoopste plek. null = onbekend. */
export function opslagPer100(svc: ClusterService | null, id: string): number | null {
  const s = getAdapter(id)?.storage;
  if (!s) return null;
  if (s.priceStep) return r2(Math.ceil(100 / s.priceStep.gb) * s.priceStep.price);
  const eigen = (svc?.db ? alle(svc) : []).filter((r) => r.aanbieder === id && r.soort === "opslag" && r.nagekeken).flatMap((r) => (JSON.parse(r.inhoud) as OpslagPrijzen).gewoon ?? []);
  const per = eigen.length ? Math.min(...eigen) : s.pricePerGbMonth;
  return per ? r2(per * 100) : null;
}

/** Een lijst van een aanbieder of plek die er niet meer is gaat weg, en de cloud rekent alleen nog met opslagprijzen die er nu staan. */
function ruimOp(svc: ClusterService, van: Bron[], er: Rij[]) {
  const geldt = new Set(van.map((b) => `${b.id}/${b.regio}/${b.soort}`)), blijft = er.filter((r) => geldt.has(`${r.aanbieder}/${r.regio}/${r.soort}`));
  wisOpslagPrijzen();
  for (const r of blijft) if (r.soort === "opslag" && r.nagekeken) zetOpslagPrijzen(r.aanbieder, r.regio, JSON.parse(r.inhoud) as OpslagPrijzen);
  if (blijft.length === er.length) return;
  const weg = svc.db!.prepare("DELETE FROM prijslijsten WHERE aanbieder = ? AND regio = ? AND soort = ?");
  try { svc.db!.transaction(() => { for (const r of er) if (!blijft.includes(r)) weg.run(r.aanbieder, r.regio, r.soort); })(); } catch (e) { if (!isNotLeader(e)) throw e; }
}

/**
 * Op de leider: alle lijsten van één aanbieder nu opnieuw ophalen, omdat de eigenaar er zelf iets aan veranderde. Dat is geen prijswijziging
 * van de aanbieder, dus het komt niet bij 'Wat er veranderde' en niet bij de meldingen.
 */
export async function prijzenOpnieuw(svc: ClusterService, id: string, nu = Date.now()): Promise<void> {
  if (!svc.db) return;
  const van = bronnen(svc);
  // Een ronde die al loopt heeft misschien nog de oude gegevens; die eerst laten uitlopen.
  await bezig?.catch(() => null);
  ruimOp(svc, van, alle(svc));
  await Promise.all(van.filter((b) => b.id === id).map((b) => haal(svc, b, nu, true)));
}

let bezig: Promise<void> | null = null;
/** Op de leider, elke minuut: kijk na wat aan de beurt is. Met `alles` nu alles. */
export function prijsRonde(svc: ClusterService, nu = Date.now(), alles = false): Promise<void> {
  return (bezig ??= (async () => {
    if (!svc.db) return;
    const er = new Map(alle(svc).map((r) => [`${r.aanbieder}/${r.regio}/${r.soort}`, r])), per = prijzenUren(svc) * UUR, van = bronnen(svc);
    ruimOp(svc, van, [...er.values()]);
    await Promise.all(van.filter((b) => { const r = er.get(`${b.id}/${b.regio}/${b.soort}`); return alles || !r || nu - r.gevraagd >= (r.fout ? Math.min(NA_FOUT, per) : per); }).map((b) => haal(svc, b, nu)));
    const grens = nu - prijzenDagen() * DAG;
    if (svc.db.prepare("SELECT 1 FROM prijs_wijzigingen WHERE at < ? LIMIT 1").get(grens)) svc.db.prepare("DELETE FROM prijs_wijzigingen WHERE at < ?").run(grens);
  })().finally(() => { bezig = null; }));
}

// ───────── Gebruiken ─────────

/**
 * De maandprijs van een draaiende server, zonder wat er los bij komt: de prijs van nu uit de eigen lijst, anders wat de aanbieder bij het
 * maken opgaf of de console wist. null = onbekend.
 */
export function serverPrijs(svc: ClusterService, n: { provider: string; region: string | null; size: string | null; monthly_cost?: number | null }): number | null {
  if (n.provider === "manual") return 0;
  const r = n.region ? rij(svc, { id: n.provider, regio: n.region, soort: "servers" }) : undefined, nu = r?.nagekeken ? uit(r).sizes.find((s) => s.size === n.size)?.monthly : null;
  if (typeof nu === "number") return nu;
  let vast: Record<string, number> = {};
  try { vast = JSON.parse(svc.getSetting("cost_servers") || "{}") as Record<string, number>; } catch { /* geen prijzen */ }
  return serverPrice(vast, n);
}
/** Wat er bij een server op deze plek los bij komt: vast adres en schijf. */
export function prijsBij(svc: ClusterService, id: string, regio: string | null): number {
  const r = regio ? rij(svc, { id, regio, soort: "servers" }) : undefined;
  return r?.nagekeken ? uit(r).bij : erBij(id);
}
/** Wat verkeer naar buiten kost bij deze aanbieder: uit de eigen lijst, anders de vaste prijs. undefined = onbekend. `size`: het formaat van de server. */
export function verkeerPrijs(svc: ClusterService, soort: Soort, id: string, regio: string, size?: string | null): Verkeer | undefined {
  const vast = vastVerkeer(soort, id), r = rij(svc, { id, regio, soort });
  if (!vast || !r?.nagekeken) return vast;
  if (soort === "opslag") return { ...vast, gb: (JSON.parse(r.inhoud) as OpslagPrijzen).verkeer ?? vast.gb };
  const v = uit(r).verkeer;
  return v ? { ...vast, gb: v.gb, vrij: v.vrij[size ?? ""] ?? vast.vrij } : vast;
}
/** Wat een GB uit het archief halen hier kost. null = deze aanbieder heeft geen archief, of de prijs is onbekend. */
export function ophaalPrijs(svc: ClusterService, id: string, regio: string): number | null {
  const r = rij(svc, { id, regio, soort: "opslag" });
  return (r?.nagekeken ? (JSON.parse(r.inhoud) as OpslagPrijzen).ophalen : undefined) ?? vastOphalen(id);
}

/** Voor onder een scherm: sinds wanneer de prijzen kloppen (de oudste telt), en bij wie nakijken nu niet lukt. */
export function prijsStand(svc: ClusterService) {
  const er = new Map(alle(svc).map((r) => [`${r.aanbieder}/${r.regio}/${r.soort}`, r])), van = bronnen(svc).map((b) => ({ b, r: er.get(`${b.id}/${b.regio}/${b.soort}`) }));
  const goed = van.flatMap(({ r }) => (r?.nagekeken ? [r.nagekeken] : []));
  return { nagekeken: goed.length ? Math.min(...goed) : null, mis: [...new Set(van.filter(({ r }) => r?.fout).map(({ b }) => getAdapter(b.id)!.name))] };
}

// ───────── Het scherm Prijzen ─────────

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

function scherm(svc: ClusterService) {
  const er = alle(svc), van = bronnen(svc), ids = [...new Set([...van.map((b) => b.id), ...svc.cfg.stores.map((s) => aanbieder(s) ?? storeOfferId(s.name, Object.keys(svc.cfg.providers)))])].filter((id): id is string => !!id && !!getAdapter(id));
  const nodes = svc.nodes(LEVEND);
  const wijzigingen = (svc.db!.prepare("SELECT at, aanbieder, regio, soort, wat, oud, nieuw FROM prijs_wijzigingen ORDER BY at DESC, id DESC LIMIT 30").all() as { at: number; aanbieder: string; regio: string; soort: Soort; wat: string; oud: number; nieuw: number }[])
    .map((w) => { const a = getAdapter(w.aanbieder); return { ...w, naam: a?.name ?? w.aanbieder, plek: (w.soort === "servers" ? a?.servers?.regions : a?.storage?.regions)?.find((r) => r.id === w.regio)?.label ?? w.regio }; });
  return {
    enabled: true, uren: prijzenUren(svc), keuzes: UREN, ...prijsStand(svc), wijzigingen,
    aanbieders: ids.map((id) => {
      const a = getAdapter(id)!, hier = er.filter((r) => r.aanbieder === id && r.nagekeken), mis = er.filter((r) => r.aanbieder === id && r.fout);
      const plekken = hier.filter((r) => r.soort === "servers").flatMap((r) => {
        const l = uit(r), g = l.sizes.filter((s) => s.monthly !== null).sort((x, y) => x.monthly! - y.monthly!)[0], plek = a.servers?.regions.find((x) => x.id === r.regio);
        return plek ? [{ id: r.regio, plek: plek.label, aantal: l.sizes.length, vanaf: g ? r2(g.monthly! + l.bij) : null, nagekeken: r.nagekeken }] : [];
      }).sort((x, y) => (x.vanaf ?? Infinity) - (y.vanaf ?? Infinity));
      return {
        id, naam: a.name, nagekeken: hier.length ? Math.min(...hier.map((r) => r.nagekeken)) : null, fout: mis[0]?.fout ?? null, plekken,
        servers: nodes.filter((n) => n.provider === id).map((n) => { const p = serverPrijs(svc, n); return { plek: a.servers?.regions.find((r) => r.id === n.region)?.label ?? n.region ?? "", size: n.size ?? "", bedrag: p === null ? null : r2(p + prijsBij(svc, id, n.region)) }; }),
        opslag: opslagVan(svc, id),
      };
    }),
  };
}
/** De opslag bij deze aanbieder die je gebruikt: per 100 GB per maand, of per blok. */
function opslagVan(svc: ClusterService, id: string) {
  const a = getAdapter(id)!, van = svc.cfg.stores.filter((s) => !s.eigen && (aanbieder(s) ?? storeOfferId(s.name, [id])) === id);
  return [...new Set(van.map((s) => s.region ?? ""))].map((regio) => {
    const r = rij(svc, { id, regio, soort: "opslag" }), nu = r?.nagekeken ? (JSON.parse(r.inhoud) as OpslagPrijzen) : {}, per = (v: number | null | undefined) => (v ? r2(v * 100) : null);
    return { plek: a.storage?.regions.find((x) => x.id === regio)?.label ?? "", stap: a.storage?.priceStep ?? null, gewoon: per(nu.gewoon ?? a.storage?.pricePerGbMonth), zuinig: per(nu.zuinig ?? vastePrijs(id, "zuinig")), archief: per(nu.archief ?? vastePrijs(id, "archief")), vast: r?.nagekeken ? null : a.storage?.priceInfo?.checked ?? null };
  });
}

export function prijzenRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/prijzen";
  const uitgezet = () => { const svc = kern(); return !svc?.db ? { enabled: false } : Object.values(svc.cfg.providers).some((p) => p.api) ? { enabled: false, beheerd: true } : null; };
  const nodig = () => {
    if (uitgezet()) throw fout(400, "Deze cloud houdt zelf geen prijzen bij.");
    const svc = kern()!;
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    return svc;
  };

  app.get(pad, async () => uitgezet() ?? scherm(kern()!));

  /** Alle formaten op één plek. */
  app.get<{ Params: { aanbieder: string; regio: string } }>(`${pad}/:aanbieder/:regio`, { schema: { params: object({ aanbieder: string(40), regio: string(60) }, ["aanbieder", "regio"]) } }, async (req) => {
    const svc = nodig(), { aanbieder: id, regio } = req.params, r = rij(svc, { id, regio, soort: "servers" });
    if (!r?.nagekeken) throw fout(404, "Van deze plek zijn nog geen prijzen bekend.");
    const l = uit(r);
    return { nagekeken: r.nagekeken, formaten: l.sizes.map((s) => ({ size: s.size, cpus: s.cpus, ram: s.ramGb, schijf: l.schijf[s.size] ?? null, bedrag: s.monthly === null ? null : r2(s.monthly + l.bij) })) };
  });

  app.put<{ Body: { uren: number } }>(pad, { schema: { body: object({ uren: { type: "integer", enum: UREN } }, ["uren"]) } }, async (req) => { nodig().setSettingRaw("prijzen_uren", String(req.body.uren)); return { ok: true }; });

  let laatst = 0;
  /** Nu alles nakijken, hooguit eens per minuut. */
  app.post(`${pad}/nu`, async () => {
    const svc = nodig();
    if (Date.now() - laatst > 60_000) { laatst = Date.now(); await prijsRonde(svc, Date.now(), true); }
    return scherm(svc);
  });
}
