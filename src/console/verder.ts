/**
 * Je cloud is weg, of hij slaapt, en je laat hem op een andere plek verdergaan. De eigenaar kiest de aanbieder, de plek en de grootte; Beheer begint daar met
 * één server en de laatste back-up. Meer servers kiest hij daarna in de cloud zelf, bij Profiel. Komt de oude cloud terug, dan gaat die op slot
 * (../cluster/opvolging.ts). Beheer begint er nooit uit zichzelf mee: een storing van een uur is geen reden om te verhuizen.
 */
import { getAdapter } from "../cluster/adapters.js";
import type { SizeOption } from "../cluster/adapters/types.js";
import { readManifest, type Manifest } from "../cluster/admin.js";
import { bereik, type Bereik } from "../cluster/bereik.js";
import { makeProvider } from "../cluster/providers.js";
import { schijfBij } from "../cluster/schijfmaat.js";
import { makeStore } from "../cluster/stores.js";
import { fetchSizes } from "./catalog.js";
import { uitKopie } from "./gelijk.js";
import { heeftHulp } from "./hulp.js";
import { bekend } from "./overzicht.js";
import type { Kluis } from "./routes/basis.js";
import { bezig, startLaunch } from "./starten.js";
import type { AdminConfig } from "./vault.js";

export type Toestand = Bereik | "slaapt" | "leeg";
const toestand = async (k: Kluis, m: Manifest | null, wachtMs = 0): Promise<Toestand> => (!m ? "leeg" : m.state === "asleep" ? "slaapt" : bereik(k.cfg(), m, k.appUrl(k.cfg()), wachtMs, bekend(k.cfg())));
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
  const [m, opslag] = await Promise.all([readManifest(c), Promise.all(c.stores.map(async (s) => ({ naam: s.name, ok: await makeStore(s).getBuffer("manifest.enc").then(() => true, () => false) })))]);
  const was = new Set((m?.nodes ?? []).filter((n) => n.kind === "data").map((n) => n.provider));
  return {
    toestand: await toestand(k, m), gezien: m?.updated ?? null, opslag,
    aanbieders: k.serverOffers().map((o) => ({ id: o.id, naam: o.name, land: o.home, sleutel: !!c.providers[o.id], was: was.has(o.id), velden: o.fields, hulp: o.keyHelp, account: o.signupUrl }))
      .sort((a, b) => Number(b.sleutel) - Number(a.sleutel) || Number(a.was) - Number(b.was)),
  };
}

export interface Maat { size: string; cpus: number; ram: number; monthly: number | null; schijf?: number }
/** Van klein, gewoon en ruim steeds de goedkoopste. */
export function maten(l: (SizeOption & { gb?: number })[]): Maat[] {
  const prijs = (s: SizeOption) => s.monthly ?? s.ramGb * 3, uit = new Map<string, Maat>();
  for (const gb of [2, 4, 8]) {
    const s = l.filter((x) => !x.uit && x.ramGb >= gb).sort((a, b) => prijs(a) - prijs(b) || b.ramGb - a.ramGb)[0];
    if (s) uit.set(s.size, { size: s.size, cpus: s.cpus, ram: s.ramGb, monthly: s.monthly, ...(s.gb ? { schijf: s.gb } : {}) });
  }
  return [...uit.values()];
}

/** De plekken van een aanbieder, met wat een server er kost. Een nieuwe sleutel gaat pas in de kluis als de aanbieder hem aanneemt. */
export async function plekken(k: Kluis, id: string, velden: Record<string, unknown> = {}) {
  const c = k.cfg(), o = k.serverOffers().find((x) => x.id === id);
  if (!o || beheerd(c)) throw new Error("Kies een aanbieder uit de lijst.");
  const cfg: Record<string, string> = { ...(c.providers[id] ?? {}) };
  for (const v of o.fields) { const w = velden[v.key]; if (typeof w === "string" && w.trim()) cfg[v.key] = w.trim(); }
  const mist = o.fields.find((v) => !v.optional && !cfg[v.key]);
  if (mist && !c.providers[id]) throw new Error(`Vul nog in: ${mist.label}.`);
  const inlogfout = (e: unknown) => new Error(`Inloggen bij ${o.name} lukt niet: ${(e as Error).message.replace(/https?:\/\/\S+/, "").slice(0, 160)}`);
  try { await makeProvider(id, cfg).list(c.cluster); } catch (e) { throw inlogfout(e); }
  // Alles wat in je cloud staat moet op de schijf passen, en een grotere schijf kan geld kosten.
  const s = getAdapter(id)!.servers!.schijf, nodig = (await readManifest(c))?.schijf ?? 0, mis: unknown[] = [];
  const ruim = async (regio: string) => {
    const [alle, bij] = await Promise.all([fetchSizes(id, cfg, regio).catch((e) => { mis.push(e); return []; }), s?.inbegrepen?.(cfg, regio).catch(() => ({})) ?? {}]) as [SizeOption[], Record<string, number>];
    return alle.flatMap((x) => { const d = schijfBij(s, cfg, bij[x.size], nodig); return d ? [{ ...x, gb: d.gb, monthly: x.monthly === null ? null : Math.round((x.monthly + d.extra) * 100) / 100 }] : []; });
  };
  const l = (await Promise.all(o.regions.map(async (r) => ({ id: r.id, plaats: r.city, land: r.country, maten: maten(await ruim(r.id)) })))).filter((r) => r.maten.length);
  // Niet elke aanbieder zegt bij het opsommen al dat een sleutel niet klopt; dan blijkt het hier.
  if (mis.length === o.regions.length) throw inlogfout(mis[0]);
  if (!l.length) throw new Error(nodig ? `${o.name} heeft nu geen server met ${nodig} GB schijf, en dat heeft je cloud nodig. Kies een andere aanbieder.` : `${o.name} heeft nu geen geschikte server. Kies een andere aanbieder.`);
  if (JSON.stringify(c.providers[id]) !== JSON.stringify(cfg)) { c.providers[id] = cfg; k.save(); }
  return { id, naam: o.name, plekken: l };
}

export async function ga(k: Kluis, keus: { id?: string; plek?: string; maat?: string }) {
  const c = k.cfg(), a = getAdapter(keus.id ?? ""), r = a?.servers?.regions.find((x) => x.id === keus.plek);
  if (beheerd(c) || !a || !r || !keus.maat || !c.providers[a.id]) throw new Error("Kies eerst een plek.");
  if (bezig()) throw new Error("Er wordt al gestart");
  // Eerst wat je het laatst in de cloud veranderde; de sleutel van deze aanbieder blijft daarbij staan.
  if (await uitKopie(c).catch(() => false)) k.bewaar();
  const m = await readManifest(c), nu = await moetWeg(k, m, "Je cloud draait gewoon. Verhuizen doe je in je cloud, bij Profiel.");
  if (nu === "leeg") throw new Error("In je opslag staat geen back-up, of geen enkele opslag antwoordt. Zonder back-up kan je cloud niet verder.");
  const first = { provider: a.id, region: r.id, size: keus.maat, country: r.country }, was = { policy: c.policy, preset: c.console.preset };
  if (m!.schijf) Object.assign(first, { disk: m!.schijf });
  c.policy = { ...c.policy, minDataNodes: 1, witnesses: 0, placement: [{ ...first, kind: "data" }] };
  delete c.console.preset;
  try { return await startLaunch(k, c, first, m!.term + 1, { settings: {}, nietVanzelf: true }, nu !== "slaapt"); }
  catch (e) { c.policy = was.policy; if (was.preset) c.console.preset = was.preset; k.bewaar(); throw e; }
}
