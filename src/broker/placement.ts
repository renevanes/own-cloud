/**
 * Waar de servers en opslag van een bundel komen ("Aanbod en prijzen" in het beheer). Servers kunnen bij Scaleway (eigen
 * project van de klant, src/broker/provision.ts) en bij UpCloud, Hetzner en OVHcloud (via de serverproxy, src/broker/servers.ts),
 * ook gemengd. De keuzes komen uit de adapters in de registry: regio's met de formaten en live prijzen (`fetchSizes`, met
 * de sleutel van de Dienst). Opslag blijft bij Scaleway.
 * Controle bij het bewaren: bekende regio's en formaten, één server, of minstens twee met gegevens (≥ 2 GB geheugen) en een
 * witness, en de werkkopie en back-up op verschillende plekken.
 */
import { getAdapter } from "../cluster/adapters.js";
import type { SizeOption } from "../cluster/adapters/types.js";
import type { Ctx } from "./context.js";
import { SERVER_PROVIDERS, type Bundle, type BundlePlacement, type ServerProviderId } from "./config.js";
import { hasProvider, isProxied, providerName } from "./servers.js";
import { setSetting } from "./db.js";
import { catalogus, formaten } from "./ovh/winkel.js";

/** Te vervangen in tests: formaten en prijzen in een regio bij een aanbieder (met de sleutel van de Dienst). */
export const placementNet = {
  sizes: (provider: ServerProviderId, fields: Record<string, string>, region: string): Promise<SizeOption[]> => getAdapter(provider)!.servers!.fetchSizes(fields, region),
};

const MAX_SERVERS = 9;
const CACHE_MS = 10 * 60_000;
type Sizes = Record<string, SizeOption[]>;
const cache = new Map<ServerProviderId, { at: number; key: string; sizes: Sizes }>();

const adapter = (p: ServerProviderId) => getAdapter(p)!;
/** Bij OVHcloud alleen plekken in de EU, net als bij de andere. */
export const serverRegions = (p: ServerProviderId = "scaleway") => adapter(p).servers!.regions.filter((r) => p !== "ovh" || r.country !== "GB");
/** Opslag blijft bij Scaleway Object Storage (eigen project van de klant, met een sleutel die alleen daar werkt). */
export const storageRegions = () => adapter("scaleway").storage!.regions;

/** Sleutel van de Dienst voor een aanbieder (velden zoals de adapter ze kent), of null als hij er geen heeft. */
function dienstFields(ctx: Ctx, p: ServerProviderId): Record<string, string> | null {
  if (p === "scaleway") return ctx.cfg.scaleway.secretKey ? { secretKey: ctx.cfg.scaleway.secretKey, api: ctx.cfg.scaleway.url } : null;
  if (p === "ovh") return hasProvider(ctx, p) ? { sleutel: ctx.cfg.ovh.appKey, api: ctx.cfg.ovh.url } : null;
  return hasProvider(ctx, p) ? { token: ctx.cfg[p].token, api: ctx.cfg[p].url } : null;
}

/** Formaten per regio bij één aanbieder (10 minuten bewaard). Gooit een fout zonder sleutel of als niets lukt. */
export async function providerSizes(ctx: Ctx, p: ServerProviderId): Promise<Sizes> {
  const f = dienstFields(ctx, p);
  if (!f) throw new Error(`De Dienst heeft geen ${providerName(p)}-sleutel`);
  const key = JSON.stringify(f);
  const hit = cache.get(p);
  if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) return hit.sizes;
  const out: Sizes = {};
  let any = false;
  await Promise.all(serverRegions(p).map(async (r) => {
    try { out[r.id] = p === "ovh" ? await formaten(ctx, r.id) : await placementNet.sizes(p, f, r.id); any = true; } catch { /* deze regio niet */ }
  }));
  if (!any) throw new Error(`Prijzen ophalen bij ${providerName(p)} lukt niet`);
  cache.set(p, { at: Date.now(), key, sizes: out });
  return out;
}

/** Formaten van alle aanbieders waar de Dienst een sleutel voor heeft (per aanbieder, dan per regio). */
export async function placementSizes(ctx: Ctx): Promise<Partial<Record<ServerProviderId, Sizes>>> {
  const out: Partial<Record<ServerProviderId, Sizes>> = {};
  await Promise.all(SERVER_PROVIDERS.map(async (p) => { try { out[p] = await providerSizes(ctx, p); } catch { /* niet bij deze aanbieder */ } }));
  return out;
}

/**
 * Voor de editor: per aanbieder de regio's met formaten en prijzen (of een foutmelding), en de plekken voor opslag.
 * UpCloud, Hetzner en OVHcloud staan erbij met `ready: false` zolang de Dienst er geen token voor heeft.
 */
export async function placementOptions(ctx: Ctx) {
  const providers = await Promise.all(SERVER_PROVIDERS.map(async (p) => {
    const ready = !!dienstFields(ctx, p);
    let sizes: Sizes | null = null, error: string | null = null;
    if (!ready) error = p === "scaleway" ? "De Dienst heeft geen Scaleway-sleutel" : p === "ovh" ? "Koppel eerst je account bij OVHcloud" : `Vul eerst het ${providerName(p)}-token van de Dienst in`;
    else try { sizes = await providerSizes(ctx, p); } catch (e) { error = (e as Error).message; }
    return {
      id: p, name: adapter(p).name, ready, error,
      regions: serverRegions(p).map((r) => ({ id: r.id, label: r.label, city: r.city, country: r.country, sizes: sizes?.[r.id] ?? null })),
    };
  }));
  const scw = providers[0];
  return {
    // Oudere beheerpagina's: alleen Scaleway.
    provider: "scaleway", name: scw.name, error: scw.error, regions: scw.regions,
    providers,
    storage: storageRegions().map((r) => ({ id: r.id, label: r.label, country: r.country })),
    rules: { minData: 1, minWitness: 0, max: MAX_SERVERS, dataRamGb: 2 },
  };
}

/**
 * Een lijst servers controleren en netjes maken: [{provider, region, size, kind}] → BundlePlacement (land uit de regio;
 * zonder provider: Scaleway). Met `sizes` (live formaten) ook of het formaat in die regio bestaat en of een server met
 * gegevens genoeg geheugen heeft. `ready` zegt welke aanbieders de Dienst kan gebruiken (standaard alle).
 */
export function checkPlacement(raw: unknown, sizes: Partial<Record<ServerProviderId, Sizes>> | null, ready: (p: ServerProviderId) => boolean = () => true): BundlePlacement[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("Kies één server met gegevens, of minstens twee met een witness erbij");
  if (raw.length > MAX_SERVERS) throw new Error(`Hooguit ${MAX_SERVERS} servers per bundel`);
  const out = raw.map((p: any, i: number) => {
    const n = `Server ${i + 1}`;
    const kind = p?.kind === "witness" ? "witness" : p?.kind === "data" ? "data" : null;
    if (!kind) throw new Error(`${n}: kies "gegevens" of "witness"`);
    const provider = (p?.provider ?? "scaleway") as ServerProviderId;
    if (!SERVER_PROVIDERS.includes(provider)) throw new Error(`${n}: kies Scaleway, UpCloud, Hetzner of OVHcloud`);
    if (!ready(provider) && provider === "ovh") throw new Error(`${n}: koppel eerst je account bij OVHcloud`);
    if (!ready(provider)) throw new Error(`${n}: vul eerst het ${providerName(provider)}-token van de Dienst in`);
    const r = serverRegions(provider).find((x) => x.id === String(p?.region ?? ""));
    if (!r) throw new Error(`${n}: kies een regio van ${providerName(provider)}`);
    let size = String(p?.size ?? "").trim();
    if (provider === "scaleway") size = size.toUpperCase();
    if (provider === "hetzner") size = size.toLowerCase();
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{1,30}$/.test(size)) throw new Error(`${n}: kies een formaat`);
    const known = sizes?.[provider]?.[r.id];
    if (known) {
      const s = known.find((x) => x.size.toUpperCase() === size.toUpperCase());
      if (!s) throw new Error(`${n}: formaat ${size} bestaat niet in ${r.label}`);
      size = s.size;
      if (kind === "data" && s.ramGb < 2) throw new Error(`${n}: een server met gegevens heeft minstens 2 GB geheugen nodig (${size} heeft ${s.ramGb} GB)`);
    }
    return { provider, region: r.id, size, country: r.country, kind } satisfies BundlePlacement;
  });
  // Eén server: geen overname bij een storing, wel de laagste kosten. Daartussenin (twee zonder witness) kan niemand beslissen.
  if (out.length === 1 && out[0].kind === "data") return out;
  if (out.filter((p) => p.kind === "data").length < 2) throw new Error("Kies één server met gegevens, of minstens twee met een witness erbij");
  if (!out.some((p) => p.kind === "witness")) throw new Error("Een bundel heeft een witness nodig: die beslist mee bij een storing");
  return out;
}

/** Kan de Dienst servers bij deze aanbieder maken? (Scaleway altijd: het project van de klant.) */
export const providerReady = (ctx: Ctx) => (p: ServerProviderId) => p === "scaleway" || (isProxied(p) && hasProvider(ctx, p));

/** Werkkopie (replica) en back-up: elk één keer, op een plek van Scaleway Object Storage, niet op dezelfde plek. De back-up mag in de goedkope soort. */
export function checkStorage(raw: unknown): Bundle["storage"] {
  if (!Array.isArray(raw)) throw new Error("Kies waar de opslag komt");
  const out = raw.map((x: any) => {
    const r = storageRegions().find((y) => y.id === String(x?.region ?? ""));
    if (!r) throw new Error("Kies een plek voor de opslag");
    if (x?.purpose !== "replica" && x?.purpose !== "backup") throw new Error("Opslag is een werkkopie of een back-up");
    return { region: r.id, purpose: x.purpose as "replica" | "backup", ...(x.purpose === "backup" && x.zuinig === true ? { zuinig: true } : {}) };
  });
  const rep = out.filter((x) => x.purpose === "replica"), bk = out.filter((x) => x.purpose === "backup");
  if (rep.length !== 1 || bk.length !== 1) throw new Error("Kies één plek voor de werkkopie en één voor de back-up");
  if (rep[0].region === bk[0].region) throw new Error("Zet de back-up op een andere plek dan de werkkopie");
  return [rep[0], bk[0]];
}

/** Ontbrekende formaten in de kostentabel aanvullen met de live prijs (voor de marge in het beheer). */
export async function fillCosts(ctx: Ctx, placement: BundlePlacement[], sizes: Partial<Record<ServerProviderId, Sizes>>) {
  let changed = false;
  const servers = { ...ctx.cfg.costs.servers }, serversJaar = { ...ctx.cfg.costs.serversJaar };
  // OVHcloud heeft ook een prijs met een jaar vooruit betaald.
  const vps = placement.some((p) => p.provider === "ovh") ? await catalogus(ctx).catch(() => []) : [];
  for (const p of placement) {
    const jaar = p.provider === "ovh" ? vps.find((v) => v.code === p.size)?.jaar : null;
    if (jaar && !serversJaar[p.size]) { serversJaar[p.size] = (jaar / 100).toFixed(2); changed = true; }
    if (servers[p.size]) continue;
    const s = sizes[p.provider]?.[p.region]?.find((x) => x.size.toUpperCase() === p.size.toUpperCase());
    if (s?.monthly != null) { servers[p.size] = s.monthly.toFixed(2); changed = true; }
  }
  if (!changed) return;
  ctx.cfg.costs = { ...ctx.cfg.costs, servers, serversJaar };
  setSetting(ctx.db, "costs", ctx.cfg.costs);
}
