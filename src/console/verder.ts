/**
 * Je cloud is weg, of hij slaapt, en je laat hem op een andere plek verdergaan. De eigenaar kiest de aanbieder, de plek en de grootte; Beheer begint daar met
 * één server en de laatste back-up. Meer servers kiest hij daarna in de cloud zelf, bij Profiel. Komt de oude cloud terug, dan gaat die op slot
 * (../cluster/opvolging.ts). Beheer begint er nooit uit zichzelf mee: een storing van een uur is geen reden om te verhuizen.
 *
 * Kan ook met een back-up van een eerder moment (../cluster/terugkijken.ts): als er iemand in je cloud is geweest, of als er iets kapotging. Is er ingebroken,
 * dan mag het ook terwijl de oude cloud nog antwoordt: juist die is dan niet meer te vertrouwen.
 */
import { getAdapter } from "../cluster/adapters.js";
import { geenNieuweData, geenNieuweServer, magNieuweServer } from "../cluster/geenieuwe.js";
import type { SizeOption } from "../cluster/adapters/types.js";
import type { Manifest } from "../cluster/admin.js";
import { bereik, type Bereik } from "../cluster/bereik.js";
import { makeProvider } from "../cluster/providers.js";
import { schijfBij } from "../cluster/schijfmaat.js";
import { nietTraag } from "../cluster/schijfsnelheid.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { totWaar, zonderNa } from "../cluster/terugkijken.js";
import { fetchSizes } from "./catalog.js";
import { uitKopie } from "./gelijk.js";
import { heeftHulp } from "./hulp.js";
import { bekend } from "./overzicht.js";
import type { Kluis } from "./routes/basis.js";
import { bezig, startLaunch } from "./starten.js";
import * as sleutels from "./nieuwesleutels.js";
import type { AdminConfig } from "./vault.js";

export type Toestand = Bereik | "slaapt" | "leeg";
const toestand = async (k: Kluis, m: Manifest | null, wachtMs = 0): Promise<Toestand> => (!m ? "leeg" : m.state === "asleep" ? "slaapt" : bereik(k.cfg(), m, m.nodes.length ? k.appUrl(k.cfg()) : null, wachtMs, bekend(k.cfg())));
/** Vlak voordat er een server bij komt. Een cloud die net zijn leider kwijt is, krijgt de tijd om zelf verder te gaan. */
const OVERNEMEN = () => (process.env.CLUSTER_FAST === "1" ? 6000 : 30_000);
export const NIET_BIJ = "Je cloud antwoordt op zijn eigen adres, maar Beheer komt er via dit netwerk niet bij. Probeer een ander netwerk, bijvoorbeeld de mobiele verbinding van je telefoon.";
/** Wakker maken en ergens anders verder beginnen allebei een nieuwe server. Dat mag alleen als er echt geen cloud meer draait. */
export async function moetWeg(k: Kluis, m: Manifest | null, draait: string): Promise<Toestand> {
  const nu = await toestand(k, m, OVERNEMEN());
  if (nu === "draait") throw new Error(draait);
  if (nu === "dicht") throw new Error(NIET_BIJ);
  if (bezig()) throw new Error("Er wordt al gestart"); // nakijken duurt even, en intussen drukte je misschien nog eens
  return nu;
}
/** Bij een aanbieder die alles regelt, kiest die waar je cloud draait. */
const beheerd = (c: AdminConfig) => (!!c.console.dienst?.orderId && !heeftHulp(c)) || Object.values(c.providers).some((p) => p.api);

export async function overzicht(k: Kluis) {
  const c = k.cfg();
  if (beheerd(c)) throw new Error("Je aanbieder regelt waar je cloud draait. Vraag het daar, of stap over.");
  const [m, opslag] = await Promise.all([sleutels.laatsteStand(c), Promise.all(c.stores.map(async (s) => ({ naam: s.name, ok: await makeStore(s).getBuffer("manifest.enc").then(() => true, () => false) })))]);
  const was = new Set((m?.nodes ?? []).filter((n) => n.kind === "data").map((n) => n.provider));
  return {
    toestand: await toestand(k, m), gezien: m?.updated ?? null, opslag, /** Kan je cloud nieuwe sleutels krijgen? */ nieuw: sleutels.kan(c),
    aanbieders: k.serverOffers().map((o) => ({ id: o.id, naam: o.name, land: o.home, sleutel: !!c.providers[o.id], /** Staat de nieuwe sleutel al klaar? */ vers: !!c.console.nieuweStart?.providers[o.id], was: was.has(o.id), velden: o.fields, hulp: o.keyHelp, account: o.signupUrl, ...(o.geenNieuweData ? { geenNieuweData: o.geenNieuweData } : {}), ...(o.regions.some((r) => r.geenNieuw) ? { geenNieuwePlek: o.regions.find((r) => r.geenNieuw)!.geenNieuw } : {}) }))
      .sort((a, b) => Number(b.sleutel) - Number(a.sleutel) || Number(a.was) - Number(b.was)),
  };
}

export interface Maat { size: string; cpus: number; ram: number; monthly: number | null; schijf?: number; /** Met een langzamere schijf. */ traag?: true }
/** Van klein, gewoon en ruim steeds de goedkoopste. Is er een goedkopere met een langzamere schijf, dan staat die er als laatste bij. */
export function maten(l: (SizeOption & { gb?: number })[]): Maat[] {
  const prijs = (s: SizeOption) => s.monthly ?? s.ramGb * 3, uit = new Map<string, Maat>();
  const beste = (alle: typeof l, gb: number) => alle.filter((x) => !x.uit && x.ramGb >= gb).sort((a, b) => Number(a.monthly === null) - Number(b.monthly === null) || prijs(a) - prijs(b) || b.ramGb - a.ramGb)[0];
  const traag = beste(l.filter((x) => x.traag && x.monthly !== null), 4), gewoon = beste(nietTraag(l), 4);
  for (const s of [...[2, 4, 8].map((gb) => beste(nietTraag(l), gb)), traag && (!gewoon || gewoon.monthly === null || traag.monthly! < gewoon.monthly) ? traag : undefined]) {
    if (s) uit.set(s.size, { size: s.size, cpus: s.cpus, ram: s.ramGb, monthly: s.monthly, ...(s.gb ? { schijf: s.gb } : {}), ...(s.traag ? { traag: true as const } : {}) });
  }
  return [...uit.values()];
}

/**
 * De plekken van een aanbieder, met wat een server er kost. Een nieuwe sleutel gaat pas in de kluis als de aanbieder hem aanneemt. `inbraak`: de oude cloud
 * mag die niet krijgen. `nieuw`: alles wordt nieuw, dus de sleutel die je cloud al had telt niet.
 */
export async function plekken(k: Kluis, id: string, velden: Record<string, unknown> = {}, inbraak = false, nieuw = false) {
  const c = k.cfg(), o = k.serverOffers().find((x) => x.id === id);
  if (!o || beheerd(c)) throw new Error("Kies een aanbieder uit de lijst.");
  const in_ = nieuw ? sleutels.concept(c).providers : c.providers, geheim = o.fields.filter((v) => v.secret).map((v) => v.key);
  const cfg: Record<string, string> = { ...(in_[id] ?? (nieuw ? Object.fromEntries(Object.entries(c.providers[id] ?? {}).filter(([n]) => !geheim.includes(n))) : {})) };
  for (const v of o.fields) { const w = velden[v.key]; if (typeof w === "string" && w.trim()) cfg[v.key] = w.trim(); }
  const mist = o.fields.find((v) => !v.optional && !cfg[v.key]);
  if (mist && !in_[id]) throw new Error(`Vul nog in: ${mist.label}.`);
  if (nieuw && geheim.some((n) => cfg[n] && cfg[n] === c.providers[id]?.[n])) throw new Error(`Deze sleutel had je cloud al, dus de inbreker kent hem ook. Maak bij ${o.name} een nieuwe.`);
  const inlogfout = (e: unknown) => new Error(`Inloggen bij ${o.name} lukt niet: ${(e as Error).message.replace(/https?:\/\/\S+/, "").slice(0, 160)}`);
  try { await makeProvider(id, cfg).list(c.cluster); } catch (e) { throw inlogfout(e); }
  // Alles wat in je cloud staat moet op de schijf passen, en een grotere schijf kan geld kosten.
  const s = getAdapter(id)!.servers!.schijf, nodig = (await sleutels.laatsteStand(c))?.schijf ?? 0, mis: unknown[] = [];
  const ruim = async (regio: string) => {
    const [alle, bij] = await Promise.all([fetchSizes(id, cfg, regio).catch((e) => { mis.push(e); return []; }), s?.inbegrepen?.(cfg, regio).catch(() => ({})) ?? {}]) as [SizeOption[], Record<string, number>];
    return alle.flatMap((x) => { const d = schijfBij(s, cfg, bij[x.size], nodig); return d ? [{ ...x, gb: d.gb, monthly: x.monthly === null ? null : Math.round((x.monthly + d.extra) * 100) / 100 }] : []; });
  };
  const l = (await Promise.all(o.regions.filter((r) => magNieuweServer(id, r.id, "data")).map(async (r) => ({ id: r.id, plaats: r.city, land: r.country, maten: maten(await ruim(r.id)) })))).filter((r) => r.maten.length);
  // Niet elke aanbieder zegt bij het opsommen al dat een sleutel niet klopt; dan blijkt het hier.
  if (mis.length === o.regions.length) throw inlogfout(mis[0]);
  if (!l.length) throw new Error(geenNieuweData(id) ?? (nodig ? `${o.name} heeft nu geen server met ${nodig} GB schijf, en dat heeft je cloud nodig. Kies een andere aanbieder.` : `${o.name} heeft nu geen geschikte server. Kies een andere aanbieder.`));
  if (JSON.stringify(in_[id]) !== JSON.stringify(cfg)) { in_[id] = cfg; if (inbraak || nieuw) k.bewaar(); else k.save(); }
  return { id, naam: o.name, plekken: l };
}

/** Hoever je met een eerder moment terugkomt. `tot`: de laatste wijziging die er dan nog in staat, of null als er van toen geen volledige back-up is. */
export async function moment(k: Kluis, wanneer: unknown) {
  const { tot, oudste, stil } = await terugNaar(k, wanneer);
  return { tot, oudste, stil };
}
async function terugNaar(k: Kluis, wanneer: unknown) {
  if (typeof wanneer !== "number" || !Number.isFinite(wanneer) || wanneer <= 0 || wanneer > Date.now()) throw new Error("Kies een moment dat al geweest is.");
  const stores = await zonderNa(k.cfg().stores, wanneer), b = await totWaar(stores);
  if (b.tot === null && b.stil.length) throw new Error(`Geen antwoord van opslag ${b.stil.join(", ")}. Probeer het straks nog eens.`);
  return { stores, ...b };
}
/** Een oude leider die nog even doorgaat, mag nooit een hogere term hebben dan de nieuwe. Een onmogelijk hoge telt niet: die zet niemand per ongeluk neer. */
const HOOGSTENS = 1e6;

export async function ga(k: Kluis, keus: { id?: string; plek?: string; maat?: string; /** Met de back-up van dit moment (ms) in plaats van de laatste. */ moment?: number; /** Er is ingebroken: ook beginnen als de oude cloud nog antwoordt. */ inbraak?: boolean; /** Met nieuwe sleutels, een nieuwe opslag en dit wachtwoord. */ nieuw?: { wachtwoord?: string } }) {
  const c = k.cfg(), a = getAdapter(keus.id ?? ""), r = a?.servers?.regions.find((x) => x.id === keus.plek);
  if (beheerd(c) || !a || !r || !keus.maat || !(keus.nieuw ? sleutels.concept(c) : c).providers[a.id]) throw new Error("Kies eerst een plek.");
  const nee = geenNieuweServer(a.id, r.id, "data"); if (nee) throw new Error(nee);
  if (bezig()) throw new Error("Er wordt al gestart");
  if (keus.inbraak && keus.moment === undefined) throw new Error("Kies een moment van voor de inbraak.");
  if (keus.nieuw && !keus.inbraak) throw new Error("Nieuwe sleutels zijn er alleen na een inbraak.");
  const wachtwoord = keus.nieuw ? sleutels.keurWachtwoord(keus.nieuw.wachtwoord) : "";
  if (keus.nieuw && !sleutels.concept(c).stores.length) throw new Error("Maak eerst een nieuwe opslag.");
  const { console: wasConsole, ...rest } = c, was = { ...rest, console: { ...wasConsole } };
  const toen = keus.moment === undefined ? null : await terugNaar(k, keus.moment);
  if (toen && toen.tot === null) throw new Error("Van voor dat moment staat er geen volledige back-up in je opslag. Kies een later moment.");
  // Vanaf hier lezen we alles zoals het op dat moment was, ook de instellingen die de cloud bewaarde.
  const zoalsToen = () => { if (toen) c.stores = c.stores.map((s): StoreConfig => ({ ...s, ...(toen.stores.find((x) => x.name === s.name) ?? {}) })); };
  try {
    // Wat de opslag in de laatste seconde van het gat aanneemt telt niet mee; de nieuwe cloud begint daarna pas met schrijven.
    if (toen) await new Promise((klaar) => setTimeout(klaar, 2000));
    const nuDaar = await sleutels.laatsteStand(c);
    zoalsToen();
    // Eerst wat je het laatst in de cloud veranderde; de sleutel van deze aanbieder blijft daarbij staan.
    if (await uitKopie(c).catch(() => false)) { zoalsToen(); if (!toen) k.bewaar(); }
    const m = toen ? await sleutels.laatsteStand(c) ?? nuDaar : nuDaar;
    const nu = keus.inbraak ? "weg" : await moetWeg(k, nuDaar, "Je cloud draait gewoon. Verhuizen doe je in je cloud, bij Profiel.");
    if (bezig()) throw new Error("Er wordt al gestart");
    if (!toen && (!m || nu === "leeg")) throw new Error("In je opslag staat geen back-up, of geen enkele opslag antwoordt. Zonder back-up kan je cloud niet verder.");
    const first = { provider: a.id, region: r.id, size: keus.maat, country: r.country };
    if (m?.schijf) Object.assign(first, { disk: m.schijf });
    c.policy = { ...c.policy, minDataNodes: 1, witnesses: 0, placement: [{ ...first, kind: "data" }] };
    delete c.console.preset;
    const term = toen ? Math.max(toen.term, Math.min(nuDaar?.term ?? 0, toen.term + HOOGSTENS)) : m!.term;
    if (keus.nieuw) await sleutels.neem(c, was.stores, a.id, wachtwoord);
    const start = await startLaunch(k, c, first, term + 1, { settings: {}, nietVanzelf: true }, nu !== "slaapt");
    if (keus.nieuw) { void sleutels.sluitOude(c.console.vorige![0], start.nodeId).catch(() => {}); k.save(); }
    return start;
  } catch (e) {
    // Alles weer zoals het was, zodat je het opnieuw kunt proberen.
    Object.assign(c, { policy: was.policy, ...(toen ? { stores: was.stores } : {}), ...(keus.nieuw ? { masterKey: was.masterKey, providers: was.providers, dns: was.dns, herkomst: was.herkomst, vorigeGeheimen: was.vorigeGeheimen } : {}) });
    if (keus.nieuw) for (const n of ["appPasswordHash", "nieuweStart", "catalog", "vorige", "gelijk"] as const) Object.assign(c.console, { [n]: was.console[n] });
    if (was.console.preset) c.console.preset = was.console.preset;
    k.bewaar(); throw e;
  }
}
