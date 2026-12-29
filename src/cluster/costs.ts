/**
 * Kosten en budget: een schatting van wat de draaiende cloud per maand kost, per aanbieder en in totaal.
 *
 *   servers  = de maandprijs per server: wat de aanbieder bij het aanmaken gaf (nodes.monthly_cost), anders de prijs
 *              van dat formaat uit de catalogus van de console (instelling cost_servers, "aanbieder/regio/formaat").
 *              Slaapt de cloud, dan zijn er geen servers en kosten die niets.
 *   opslag   = bytes in de bucket (10^9 bytes = 1 GB) × de lijstprijs per GB per maand van die aanbieder
 *              (StorageCapability.pricePerGbMonth), of een prijs per aangebroken stap (priceStep; alle opslag van die
 *              aanbieder samen). Onbekende prijs: null ("onbekend"); telt dan niet mee.
 *   oude    = wat een back-up aan oude versies bewaart; aanbieders tellen die gewoon mee.
 *   verkeer = wat er naar buiten gaat, ook tussen je clouds, boven wat gratis is (tarieven.ts). Alleen het cluster meet dat
 *             (verkeerstand.ts); de beheerconsole weet het niet.
 *   tijdelijk = extra servers bij een update of de oefening: wat ze de afgelopen 30 dagen echt kostten (tijdelijk.ts).
 *
 * Alles is zonder btw. De btw komt er pas op het scherm bij (src/kosten.ts).
 *
 * Pure functies: de console (src/console/costs.ts) en het cluster
 * (src/cluster/service.ts, src/kosten.ts) rekenen hiermee op dezelfde manier.
 */
export const r2 = (n: number) => Math.round(n * 100) / 100;

/** "€ 12,30" */
export const euro = (n: number) => "€ " + n.toFixed(2).replace(".", ",");

type SizePrice = { size?: string; monthly?: number | null } | undefined;

/**
 * Maandprijzen per "aanbieder/regio/formaat" uit de catalogus van de console (console.catalog: per aanbieder en regio
 * het gekozen formaat voor data en witness). Alleen bekende prijzen. Gaat als instelling cost_servers naar het cluster.
 */
export function serverPrices(catalog: Record<string, Record<string, { data?: SizePrice; witness?: SizePrice }>> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [provider, regions] of Object.entries(catalog ?? {})) {
    for (const [region, picks] of Object.entries(regions ?? {})) {
      for (const s of [picks?.data, picks?.witness]) {
        if (s?.size && typeof s.monthly === "number") out[`${provider}/${region}/${s.size}`] = s.monthly;
      }
    }
  }
  return out;
}

export interface CostNode { provider: string; region?: string | null; size?: string | null; monthly_cost?: number | null }

/** Maandprijs van één server: wat de aanbieder opgaf, anders de catalogusprijs, anders null (onbekend). */
export function serverPrice(prices: Record<string, number>, n: CostNode): number | null {
  if (typeof n.monthly_cost === "number") return n.monthly_cost;
  const p = prices[`${n.provider}/${n.region ?? ""}/${n.size ?? ""}`];
  return typeof p === "number" ? p : null;
}

/**
 * Bij welke aanbieder een opslag hoort: de console noemt hem "<aanbieder>-<regio>[-backup]". Het langste
 * passende id wint; geen: null.
 */
export function storeOfferId(storeName: string, ids: string[]): string | null {
  let best: string | null = null;
  for (const id of ids) if (storeName.startsWith(`${id}-`) && (!best || id.length > best.length)) best = id;
  return best;
}

export interface ProviderCost {
  id: string;
  name: string;
  /** Servers per maand (0 als er geen draaien), of null als van een server de prijs onbekend is. */
  servers: number | null;
  /** Opslag per maand (0 zonder opslag), of null als de prijs of het gebruik onbekend is. */
  storage: number | null;
  /** Wat er is achtergebleven en niets meer gebruikt. */
  los?: number;
  /** Bytes in de opslag van deze aanbieder (null: niet te meten). */
  bytes: number | null;
  /** Verkeer naar buiten per maand, of null als de prijs onbekend is. Ontbreekt het, dan is het niet gemeten. */
  verkeer?: number | null;
  /** Tijdelijke servers van de afgelopen 30 dagen. */
  tijdelijk?: number;
  /** Wat bekend is, opgeteld. */
  total: number;
  source: "geschat" | "aanbieder";
}

export interface Estimate { providers: ProviderCost[]; total: number; complete: boolean }

/**
 * De schatting. `servers`: de draaiende servers met hun maandprijs (of null); `stores`: per opslag de aanbieder (of
 * null: dan geldt de opslagnaam als aanbieder), de bytes en de prijs per GB per maand. Volgorde: eerst de aanbieders
 * van servers, dan die van opslag, in de volgorde waarin ze voorkomen.
 */
export function estimate(
  servers: { provider: string; monthly: number | null }[],
  stores: { name: string; provider: string | null; bytes: number | null; pricePerGbMonth: number | null; step?: { gb: number; price: number } | null; /** Oude versies: hoeveel, en wat dat kost (null = de prijs is onbekend). */ oud?: { bytes: number; kosten: number | null } | null }[],
  nameOf: (id: string) => string,
): Estimate {
  const map = new Map<string, { servers: number | null; storage: number | null; bytes: number | null; step?: { gb: number; price: number }; stepBytes: number }>();
  const get = (id: string) => {
    let p = map.get(id);
    if (!p) { p = { servers: 0, storage: 0, bytes: 0, stepBytes: 0 }; map.set(id, p); }
    return p;
  };
  for (const s of servers) {
    const p = get(s.provider);
    p.servers = s.monthly === null || p.servers === null ? null : p.servers + s.monthly;
  }
  for (const s of stores) {
    const p = get(s.provider ?? s.name);
    p.bytes = s.bytes === null || p.bytes === null ? null : p.bytes + s.bytes;
    const oud = s.oud?.bytes ?? 0;
    if (s.step && s.bytes !== null) { p.step = s.step; p.stepBytes += s.bytes + oud; continue; }
    p.storage = s.bytes === null || s.pricePerGbMonth === null || p.storage === null ? null : p.storage + (s.bytes / 1e9) * s.pricePerGbMonth + (oud ? s.oud!.kosten ?? (oud / 1e9) * s.pricePerGbMonth : 0);
  }
  let total = 0;
  let complete = true;
  const providers: ProviderCost[] = [];
  for (const [id, p] of map) {
    if (p.step && p.storage !== null) p.storage += Math.max(1, Math.ceil(p.stepBytes / (p.step.gb * 1e9))) * p.step.price;
    const sv = p.servers === null ? null : r2(p.servers);
    const st = p.storage === null ? null : r2(p.storage);
    if (sv === null || st === null) complete = false;
    const t = r2((sv ?? 0) + (st ?? 0));
    total += t;
    providers.push({ id, name: nameOf(id), servers: sv, storage: st, bytes: p.bytes, total: t, source: "geschat" });
  }
  return { providers, total: r2(total), complete };
}

/** Wat er per aanbieder nog bij komt. `verkeer`: null = de prijs is onbekend. */
export type Erbij = Map<string, { verkeer?: number | null; tijdelijk?: number; /** Achtergebleven schijven, kopieën en adressen (onderdelen/prijs.ts). */ los?: number }>;
export function metErbij(e: Estimate, erbij: Erbij, nameOf: (id: string) => string): Estimate {
  const rest = new Map(erbij), providers = e.providers.map((p) => ({ ...p }));
  for (const [id] of rest) if (!providers.some((p) => p.id === id)) providers.push({ id, name: nameOf(id), servers: 0, storage: 0, bytes: 0, total: 0, source: "geschat" });
  let complete = e.complete;
  for (const p of providers) {
    const x = rest.get(p.id);
    if (!x) continue;
    if (x.verkeer !== undefined) p.verkeer = x.verkeer === null ? null : r2(x.verkeer);
    if (x.verkeer === null) complete = false;
    if (x.tijdelijk) p.tijdelijk = r2(x.tijdelijk);
    if (x.los) p.los = r2(x.los);
    p.total = r2(p.total + (p.verkeer ?? 0) + (p.tijdelijk ?? 0) + (p.los ?? 0));
  }
  return { providers, total: r2(providers.reduce((a, p) => a + p.total, 0)), complete };
}

/** Wat het verkeer van een paar servers of opslagplaatsen samen kost. `gb`: naar buiten in een maand. null = de prijs is onbekend. */
export function verkeerKost(delen: { gb: number; vrij?: number }[], t: { gb: number | null; vrij?: number; per?: string } | undefined): number | null {
  const samen = delen.reduce((a, d) => a + d.gb, 0);
  if (!samen || t?.gb === 0) return 0;
  if (!t) return null;
  const over = t.per === "server" ? delen.reduce((a, d) => a + Math.max(0, d.gb - (d.vrij ?? t.vrij ?? 0)), 0) : Math.max(0, samen - (t.vrij ?? 0));
  return over === 0 ? 0 : t.gb === null ? null : over * t.gb;
}

/** Budget uit een instelling of invoer: een positief bedrag (op centen), anders null (geen budget). */
export function parseBudget(v: unknown): number | null {
  const t = typeof v === "string" ? v.trim() : "";
  const n = typeof v === "number" ? v : /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n > 0 ? r2(n) : null;
}
