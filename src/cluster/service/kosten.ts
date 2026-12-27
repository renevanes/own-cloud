/** De kosten van je cloud: meten wat er in de opslag staat, prijzen en verbruik bij de aanbieders vragen. */
import { adapters, getAdapter } from "../adapters.js";
import { estimate, serverPrice, storeOfferId } from "../costs.js";
import { laagVan, telOp } from "../lagen.js";
import { type AccountCosts } from "../adapters/types.js";
import { type Stand } from "../../kosten.js";
import type { ClusterService } from "../service.js";

/**
 * Kosten bijwerken: een schatting (servers × maandprijs, bytes in elke bucket × de lijstprijs, zie costs.ts), plus wat de
 * aanbieder zelf als verbruik en tegoed opgeeft als hij dat laat zien. src/kosten.ts maakt er budgetten en meldingen van.
 */
export async function refreshCosts(cluster: ClusterService, vers = false) {
  let prices: Record<string, number> = {};
  try { prices = JSON.parse(cluster.getSetting("cost_servers") || "{}"); } catch { /* geen prijzen */ }
  const nodes = cluster.nodes("status IN ('provisioning','syncing','ready')").filter((n) => n.provider !== "manual");
  // Prijzen die de console niet kende: bij de aanbieder zelf vragen, hooguit eens per dag.
  for (const n of nodes) {
    const key = `${n.provider}/${n.region ?? ""}`, fields = cluster.cfg.providers[n.provider], a = getAdapter(n.provider);
    if (serverPrice(prices, n) !== null || !n.region || !fields || !a?.servers) continue;
    let p = cluster.livePrices.get(key);
    if (!p || Date.now() - p.at > 864e5) {
      const sizes = await a.servers.fetchSizes(fields as Record<string, string>, n.region).catch(() => null);
      p = { at: sizes ? Date.now() : Date.now() - 864e5 + 3600e3, prices: sizes ? Object.fromEntries(sizes.filter((s) => s.monthly !== null).map((s) => [`${key}/${s.size}`, s.monthly!])) : p?.prices ?? {} };
      cluster.livePrices.set(key, p);
    }
    prices = { ...p.prices, ...prices };
  }
  const servers = nodes.map((n) => ({ provider: n.provider, monthly: serverPrice(prices, n) }));
  const ids = adapters().filter((a) => a.storage).map((a) => a.id);
  const stores = [];
  for (const s of cluster.stores) {
    let m = cluster.storeBytes.get(s.name);
    if (!m || Date.now() - m.at > 6 * 3600e3) {
      const l = await s.list("").catch(() => null);
      const bytes = l ? l.reduce((a, o) => a + o.size, 0) : m?.bytes ?? null, kosten = l ? telOp(s.config, l, cluster.gewonePrijs(s.name)).kosten : null, archief = l ? l.some((o) => laagVan(o.klasse) === "archief") : m?.archief ?? false;
      m = { at: Date.now(), bytes, prijs: l ? (kosten !== null && bytes ? (kosten / bytes) * 1e9 : null) : m?.prijs ?? null, archief };
      cluster.storeBytes.set(s.name, m);
    }
    const provider = storeOfferId(s.name, ids), offer = provider ? getAdapter(provider)?.storage : undefined;
    stores.push({ name: s.name, provider, bytes: m.bytes, pricePerGbMonth: s.config?.eigen ? 0 : m.prijs ?? offer?.pricePerGbMonth ?? null, step: offer?.priceStep ?? null, archief: m.archief });
  }
  cluster.opslagMaten = stores;
  const e = estimate(servers, stores, (id) => getAdapter(id)?.name ?? id);
  const now = Date.now(), maand = new Date(now).toISOString().slice(0, 7);
  const providers = await Promise.all(e.providers.map(async (p) => ({ ...p, ...(await accountCosts(cluster, p.id, maand, vers ? 60e3 : 3600e3)) })));
  cluster.costs = { providers, total: e.total, complete: e.complete, sleeping: cluster.getSetting("cluster_mode") === "sleeping", at: now };
  return cluster.costs;
}

/** Verbruik en tegoed bij een aanbieder, uit de cache zolang dat jonger is dan `maxAge`. Lukt het even niet, dan de vorige. */
export async function accountCosts(cluster: ClusterService, id: string, maand: string, maxAge: number): Promise<AccountCosts> {
  const lees = getAdapter(id)?.servers?.account, fields = cluster.cfg.providers[id];
  if (!lees || !fields) return { spent: null, balance: null };
  const key = `${id}/${maand}`, oud = cluster.accounts.get(key);
  if (oud && Date.now() - oud.at < maxAge) return oud.costs;
  const nu = await lees(fields as Record<string, string>, maand).catch(() => null);
  const costs = { spent: nu?.spent ?? oud?.costs.spent ?? null, balance: nu?.balance ?? oud?.costs.balance ?? null };
  cluster.accounts.set(key, { at: Date.now(), costs });
  return costs;
}

/** Voor het scherm Kosten: de laatste stand, of nu opnieuw (hooguit eens per minuut). */
export async function kostenStand(cluster: ClusterService, vers: boolean): Promise<Stand | null> {
  if (!cluster.costs || (vers && Date.now() - cluster.costs.at > 60e3)) {
    cluster.costsBusy ??= cluster.refreshCosts(vers).finally(() => { cluster.costsBusy = null; });
    await cluster.costsBusy.catch((e) => console.error("kosten:", (e as Error).message));
  }
  return cluster.costs;
}

/** Wat er in een afgelopen maand echt verbruikt is, bij alle aanbieders die dat laten zien. */
export async function kostenVerbruik(cluster: ClusterService, maand: string): Promise<number | null> {
  const spent = (await Promise.all(Object.keys(cluster.cfg.providers).map((id) => accountCosts(cluster, id, maand, 0)))).map((x) => x.spent).filter((x) => x !== null);
  return spent.length ? spent.reduce((a, b) => a + b, 0) : null;
}
