/** Waar de proefcloud van overstap.ts langs gaat, waar zijn opslag komt, en wat dat hooguit kost. */
import { leesKeuzes, magOpslag, magServers } from "../aanbiederkeuze.js";
import { getAdapter } from "../adapters.js";
import { magNieuweServer } from "../geenieuwe.js";
import type { ProviderAdapter } from "../adapters/types.js";
import { maakPlekken, serversleutel } from "../opslagmaken.js";
import { lijst } from "../prijzen.js";
import { schijfBij } from "../schijfmaat.js";
import { nietTraag } from "../schijfsnelheid.js";
import type { ClusterService } from "../service.js";
import { bezigMet, grens, oefening } from "./regie.js";

const DAG = 864e5;
/** Zo lang mag hij hooguit duren, en minder heeft geen zin: opslag maken duurt soms een half uur en elke server komt er een voor een bij. */
const LANGST = 8, KORTST = 3;
/** Aanbieders rekenen een maand als 672 tot 730 uur; het minste uren geeft de hoogste prijs per uur. */
const UREN_MAAND = 672;
/** Zoveel plekken, en zoveel mogelijkheden per plek voor als er ergens geen server over is. */
const PLEKKEN = 3, KEUZES = 8;

/** Een server op een plek. `uur`: euro per uur. */
export interface Plek { provider: string; region: string; size: string; country?: string; disk?: number; uur: number }
/** `route`: per plek de mogelijkheden, de goedkoopste eerst. `uren`: langer duurt hij nooit. */
export interface KanOverstap { route: Plek[][]; prijs: number; uren: number; opslag: { aanbieder: string; plek: string; uur: number } | null }
export type WaaromOverstap = /** Hij kan niet op twee plekken een server huren. */ "aanbieder" | "opslag" | "prijs" | "grens" | "bezig";

/** Alle formaten waar de proefcloud op past, de goedkoopste eerst. Per plek hooguit twee, zodat er ook andere plekken tussen staan. */
async function keuzes(svc: ClusterService, a: ProviderAdapter): Promise<{ l: Plek[]; onbekend: boolean }> {
  const velden = svc.cfg.providers[a.id]; let onbekend = false;
  const l = (await Promise.all(a.servers!.regions.filter((r) => !r.uit && magNieuweServer(a.id, r.id, "data")).map(async (r) => {
    const p = await lijst(svc, a.id, r.id, 7 * DAG).catch(() => null);
    return nietTraag(p?.sizes ?? []).filter((x) => !x.uit && x.ramGb >= 2).flatMap((x): Plek[] => {
      const schijf = schijfBij(a.servers!.schijf, velden, p!.schijf[x.size], 20);
      if (!schijf) return [];
      if (x.monthly === null) { onbekend = true; return []; }
      return [{ provider: a.id, region: r.id, size: x.size, country: r.country, ...(schijf.gb && a.servers!.schijf?.kies ? { disk: schijf.gb } : {}), uur: (x.monthly + p!.bij + schijf.extra) / UREN_MAAND }];
    }).sort((x, y) => x.uur - y.uur).slice(0, 2);
  }))).flat().sort((x, y) => x.uur - y.uur).slice(0, KEUZES);
  return { l, onbekend };
}

/** Waar je cloud zelf opslag kan maken én weer weghalen met de sleutel die hij al heeft. */
function maker(svc: ClusterService): KanOverstap["opslag"] {
  const mag = leesKeuzes(svc);
  for (const [id, velden] of Object.entries(svc.cfg.providers)) {
    const a = getAdapter(id), s = a?.storage, m = s?.maken;
    if (!m?.weg || !serversleutel(a!, svc.cfg.providers) || velden.api || !magOpslag(mag, id) || (!s!.priceStep && !s!.pricePerGbMonth)) continue;
    const plek = maakPlekken(a!)[0];
    if (plek) return { aanbieder: id, plek: plek.id, uur: (s!.priceStep?.price ?? 0) / UREN_MAAND };
  }
  return null;
}

/** Voor elke server een bedrag per uur, met de opslag erbij; naar boven afgerond op een cent. */
export const bedrag = (perServer: { uur: number; uren: number }[], opslag: { uur: number; uren: number }) => Math.ceil(100 * (perServer.reduce((n, x) => n + x.uur * x.uren, 0) + opslag.uur * opslag.uren) - 1e-9) / 100;

/**
 * Langs welke aanbieders. Eerst die waar de opslag komt, dan wie het langst niet aan de beurt was, dan de goedkoopste. Heeft je cloud maar één aanbieder,
 * dan gaat hij daar naar een andere plek. `eerder`: wanneer elke aanbieder voor het laatst goed ging. `besteed`: wat er al van de grens af is.
 */
export async function kanOverstap(svc: ClusterService, eerder: Map<string, number>, besteed: number): Promise<KanOverstap | { waarom: WaaromOverstap; prijs?: number }> {
  const mag = leesKeuzes(svc), opslag = maker(svc); let onbekend = false;
  if (!opslag && !svc.stores.some((s) => !s.config.eigen)) return { waarom: "opslag" };
  const aanbieders = Object.entries(svc.cfg.providers).filter(([id, velden]) => !velden.api && magServers(mag, id)).flatMap(([id]) => { const a = getAdapter(id); return a?.servers ? [a] : []; });
  const per = (await Promise.all(aanbieders.map(async (a) => { const k = await keuzes(svc, a); onbekend ||= k.onbekend; return k.l; }))).filter((l) => l.length)
    .sort((a, b) => Number(b[0].provider === opslag?.aanbieder) - Number(a[0].provider === opslag?.aanbieder) || (eerder.get(a[0].provider) ?? 0) - (eerder.get(b[0].provider) ?? 0) || a[0].uur - b[0].uur);
  const [een] = per, elders = per.length === 1 ? een.filter((p) => p.region !== een[0].region) : [];
  const route = elders.length ? [een, [...elders, ...een.filter((p) => !elders.includes(p))]] : per.slice(0, PLEKKEN);
  if (route.length < 2) return { waarom: onbekend ? "prijs" : "aanbieder" };
  const uur = opslag?.uur ?? 0, prijs = bedrag(route.map((l) => ({ uur: l[0].uur, uren: 2 })), { uur, uren: 1 + route.length });
  // De grens telt altijd, ook als er steeds een duurdere server nodig is en alles tot het einde blijft staan.
  const samen = route.reduce((n, l) => n + Math.max(...l.map((p) => p.uur)), 0) + uur, over = grens(svc) - besteed, uren = samen ? Math.min(LANGST, Math.floor(over / samen)) : LANGST;
  if (prijs > over || uren < KORTST) return { waarom: "grens", prijs };
  if (bezigMet(svc) || oefening(svc)) return { waarom: "bezig", prijs };
  return { route, prijs, uren, opslag };
}
