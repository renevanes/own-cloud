/** De kosten van je cloud: meten wat er in de opslag staat, en dat naast de eigen prijslijst en het verbruik bij de aanbieders leggen. */
import { adapters, getAdapter } from "../adapters.js";
import { estimate, storeOfferId } from "../costs.js";
import { isNotLeader } from "../fence.js";
import { aanbieder, laagVan, telOp } from "../lagen.js";
import { TOON, lijst, prijsBij, serverPrijs } from "../prijzen.js";
import { ditVerbruik, maandTotaal, schat } from "../verbruik.js";
import { type Stand } from "../../kosten.js";
import type { ClusterService } from "../service.js";

/** Wat er in elke opslag staat, bewaard: na een herstart hoeft een scherm dan niet te wachten tot alles opnieuw geteld is. */
const MATEN = "cost_maten", METEN = 6 * 3600e3;

/** Een server met zijn vaste adres en schijf, zoals Profiel hem ook telt. */
function metBij(cluster: ClusterService, n: { provider: string; region: string | null; size: string | null; monthly_cost?: number | null }) {
  const p = serverPrijs(cluster, n);
  return p === null ? null : p + prijsBij(cluster, n.provider, n.region);
}

/**
 * Kosten bijwerken: een schatting (servers × maandprijs, bytes in elke bucket × de lijstprijs, zie costs.ts), plus wat de
 * aanbieder zelf als verbruik en tegoed opgeeft als hij dat laat zien. src/kosten.ts maakt er budgetten en meldingen van.
 */
export async function refreshCosts(cluster: ClusterService, vers = false) {
  const nodes = cluster.nodes("status IN ('provisioning','syncing','ready')").filter((n) => n.provider !== "manual");
  // Een prijs die nog niemand kent: eerst de prijslijst van die plek ophalen.
  for (const n of nodes) if (n.region && serverPrijs(cluster, n) === null && cluster.cfg.providers[n.provider] && getAdapter(n.provider)?.servers) await lijst(cluster, n.provider, n.region, TOON);
  const servers = nodes.map((n) => ({ provider: n.provider, monthly: metBij(cluster, n), created: n.created ?? 0 }));
  const ids = adapters().filter((a) => a.storage).map((a) => a.id);
  if (!cluster.storeBytes.size) try { for (const [naam, m] of Object.entries(JSON.parse(cluster.getSetting(MATEN) || "{}"))) cluster.storeBytes.set(naam, m as never); } catch { /* opnieuw meten */ }
  const stores = [];
  let gemeten = false;
  for (const s of cluster.stores) {
    let m = cluster.storeBytes.get(s.name);
    if (!m || Date.now() - m.at > METEN) {
      const l = await s.list("").catch(() => null);
      const bytes = l ? l.reduce((a, o) => a + o.size, 0) : m?.bytes ?? null, kosten = l ? telOp(s.config, l, cluster.gewonePrijs(s.name)).kosten : null, archief = l ? l.some((o) => laagVan(o.klasse) === "archief") : m?.archief ?? false;
      m = { at: Date.now(), bytes, prijs: l ? (kosten !== null && bytes ? (kosten / bytes) * 1e9 : null) : m?.prijs ?? null, archief };
      cluster.storeBytes.set(s.name, m); gemeten = true;
    }
    const provider = storeOfferId(s.name, ids) ?? (s.config ? aanbieder(s.config) : null), offer = provider ? getAdapter(provider)?.storage : undefined;
    stores.push({ name: s.name, provider, bytes: m.bytes, pricePerGbMonth: s.config?.eigen ? 0 : m.prijs ?? (offer ? cluster.gewonePrijs(s.name) : null), step: offer?.priceStep ?? null, archief: m.archief });
  }
  if (gemeten) try { cluster.setSettingRaw(MATEN, JSON.stringify(Object.fromEntries(cluster.stores.map((s) => [s.name, cluster.storeBytes.get(s.name)])))); } catch (e) { if (!isNotLeader(e)) throw e; }
  cluster.opslagMaten = stores;
  const e = estimate(servers, stores, (id) => getAdapter(id)?.name ?? id);
  const now = Date.now();
  const providers = await Promise.all(e.providers.map(async (p) => {
    const { spent, balance, uitleg } = await ditVerbruik(cluster, p.id, vers ? 60e3 : 3600e3, now);
    return { ...p, spent, balance, uitleg: uitleg ?? null, totNu: spent ?? schat(cluster, p, servers.filter((s) => s.provider === p.id), now) };
  }));
  cluster.costs = { providers, total: e.total, complete: e.complete, sleeping: cluster.getSetting("cluster_mode") === "sleeping", at: now };
  return cluster.costs;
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
export const kostenVerbruik = async (cluster: ClusterService, maand: string) => maandTotaal(cluster, maand);
