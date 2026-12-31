/** De kosten van je cloud: meten wat er in de opslag staat, en dat naast de eigen prijslijst en het verbruik bij de aanbieders leggen. */
import { adapters, getAdapter } from "../adapters.js";
import { estimate, metErbij, storeOfferId, type Erbij } from "../costs.js";
import { extraServers } from "../extraserver.js";
import { isNotLeader } from "../fence.js";
import { leesKosten } from "../klassekosten.js";
import { aanbieder, laagVan, telOp } from "../lagen.js";
import { TOON, lijst, ophaalPrijs, prijsBij, serverPrijs } from "../prijzen.js";
import { nuDubbel } from "../dubbel.js";
import { bewaarDag, opslagMaand } from "../kostendag.js";
import { schijfExtra, STANDAARD } from "../schijfmaat.js";
import { tijdelijkeKosten } from "../tijdelijk.js";
import { achtergebleven } from "../onderdelen/prijs.js";
import { verkeerErbij, verkeerNu } from "../verkeerstand.js";
import { ditVerbruik, maandTotaal, schat } from "../verbruik.js";
import { type Kostenregel, type Stand } from "../../kosten.js";
import { place } from "../places.js";
import { maat, nodeInfos } from "../updates.js";
import type { ClusterService } from "../service.js";

/** Wat er in elke opslag staat, bewaard: na een herstart hoeft een scherm dan niet te wachten tot alles opnieuw geteld is. */
const MATEN = "cost_maten", METEN = 6 * 3600e3, OUD_METEN = 24 * 3600e3;

/** Hoe groot de schijf van deze server is, zoals hij hem zelf meet. */
function gemetenSchijf(cluster: ClusterService, n: { id?: string }) {
  if (!n.id) return undefined;
  if (n.id === cluster.self?.id) return maat().schijf;
  return nodeInfos(cluster)[n.id]?.maat?.schijf;
}

/** Is de schijf of de prijs per GB onbekend, terwijl de aanbieder per GB rekent? */
export function schijfOnbekend(cluster: ClusterService, n: { id?: string; provider: string }) {
  const prijsGb = getAdapter(n.provider)?.servers?.schijf?.prijsGb;
  return !!prijsGb && schijfExtra(prijsGb, gemetenSchijf(cluster, n)) === null;
}

const SCHIJF_MEER = "cost_schijf_meer";
/** Wat Kosten eerder telde: server, adres en 25 GB schijf. */
const zonderExtra = (cluster: ClusterService, n: { provider: string; region: string | null; size: string | null; monthly_cost?: number | null }) => {
  const p = serverPrijs(cluster, n);
  return p === null ? null : p + prijsBij(cluster, n.provider, n.region);
};

/**
 * Eén keer, als grotere schijven het bedrag hoger maken terwijl de eigenaar al kosten zag: bewaren hoeveel het scheelt.
 * Een nieuwe cloud, of een schijf die later groeit, krijgt die zin niet.
 */
function onthoudSchijfMeer(cluster: ClusterService, servers: { id: string; provider: string; monthly: number | null; schijfOnbekend: boolean }[]) {
  if (cluster.getSetting(SCHIJF_MEER) || cluster.raft?.isLeader?.() === false) return;
  if (servers.some((n) => n.schijfOnbekend || n.monthly === null)) return;
  let meer = 0;
  for (const n of servers) {
    const oud = zonderExtra(cluster, cluster.nodes("status IN ('provisioning','syncing','ready')").find((x) => x.id === n.id) ?? { provider: n.provider, region: null, size: null });
    if (oud !== null && n.monthly !== null) meer += n.monthly - oud;
  }
  const eerder = !!cluster.getSetting("cost_history");
  try { cluster.setSettingRaw(SCHIJF_MEER, JSON.stringify(eerder && meer > 0.005 ? { meer: Math.round(meer * 100) / 100, gezien: false } : { meer: 0, gezien: true })); } catch (e) { if (!isNotLeader(e)) throw e; }
}

/** Een server met zijn vaste adres en schijf, zoals Profiel hem ook telt. Is de maat onbekend, dan zonder de aangenomen 25 GB. */
export function metBij(cluster: ClusterService, n: { id?: string; provider: string; region: string | null; size: string | null; monthly_cost?: number | null }) {
  const p = serverPrijs(cluster, n);
  if (p === null) return null;
  const prijsGb = getAdapter(n.provider)?.servers?.schijf?.prijsGb, extra = schijfExtra(prijsGb, gemetenSchijf(cluster, n));
  const bij = prijsBij(cluster, n.provider, n.region);
  // prijsBij rekent de eerste 25 GB al mee. Is de maat onbekend, dan halen we die eraf in plaats van 25 GB te blijven tellen.
  if (extra === null) return Math.max(p, p + bij - STANDAARD * prijsGb!);
  return p + bij + extra;
}

/**
 * Kosten bijwerken: een schatting (servers × maandprijs, bytes in elke bucket × de lijstprijs, zie costs.ts), plus wat de
 * aanbieder zelf als verbruik en tegoed opgeeft als hij dat laat zien. src/kosten.ts maakt er budgetten en meldingen van.
 */
export async function refreshCosts(cluster: ClusterService, vers = false) {
  const extra = extraServers(cluster), nodes = cluster.nodes("status IN ('provisioning','syncing','ready')").filter((n) => n.provider !== "manual" && !extra.has(n.id));
  // Een prijs die nog niemand kent: eerst de prijslijst van die plek ophalen.
  for (const n of nodes) if (n.region && serverPrijs(cluster, n) === null && cluster.cfg.providers[n.provider] && getAdapter(n.provider)?.servers) await lijst(cluster, n.provider, n.region, TOON);
  // Wat bij een verhuizing weggaat, telt niet voor een hele maand: dat staat bij de eenmalige kosten.
  const dubbel = nuDubbel(cluster), alle = nodes.map((n) => ({ id: n.id, provider: n.provider, monthly: metBij(cluster, n), created: n.created ?? 0, schijfOnbekend: schijfOnbekend(cluster, n) })), servers = alle.filter((n) => !dubbel.weg.has(n.id));
  const ids = adapters().filter((a) => a.storage).map((a) => a.id);
  if (!cluster.storeBytes.size) try { for (const [naam, m] of Object.entries(JSON.parse(cluster.getSetting(MATEN) || "{}"))) cluster.storeBytes.set(naam, m as never); } catch { /* opnieuw meten */ }
  const stores: ClusterService["opslagMaten"] = [];
  let gemeten = false;
  for (const s of cluster.stores) {
    let m = cluster.storeBytes.get(s.name);
    const telt = !s.config?.eigen && !!s.oudeVersies;
    if (!m || Date.now() - m.at > METEN || (telt && !m.oud)) {
      const l = await s.list("").catch(() => null);
      const bytes = l ? l.reduce((a, o) => a + o.size, 0) : m?.bytes ?? null, t = l && telOp(s.config, l, cluster.gewonePrijs(s.name)), archief = l ? l.some((o) => laagVan(o.klasse) === "archief") : m?.archief ?? false;
      // Oude versies ziet een gewone lijst niet, maar een aanbieder rekent ze wel. Alles opvragen duurt langer, dus eens per dag.
      let oud = m?.oud;
      // Je cloud leest alles geregeld na. Kost lezen geld in de klasse waar het staat, dan hoort dat bij wat de opslag kost.
      const kosten = !t || t.kosten === null ? null : t.kosten + leesKosten(cluster, s.config, t.bytes.zuinig);
      if (telt && (!oud || Date.now() - oud.at > OUD_METEN)) {
        const v = l && await s.oudeVersies!().catch(() => null);
        // Lukt het een keer niet, dan blijft staan wat we wisten.
        oud = { at: Date.now(), ...(v ? { bytes: v.reduce((a, o) => a + o.size, 0), kosten: telOp(s.config, v, cluster.gewonePrijs(s.name)).kosten } : { bytes: oud?.bytes ?? null, kosten: oud?.kosten ?? null }) };
      }
      m = { at: Date.now(), oud, bytes, prijs: l ? (kosten !== null && bytes ? (kosten / bytes) * 1e9 : null) : m?.prijs ?? null, archief };
      cluster.storeBytes.set(s.name, m); gemeten = true;
    }
    const provider = storeOfferId(s.name, ids) ?? (s.config ? aanbieder(s.config) : null), offer = provider ? getAdapter(provider)?.storage : undefined;
    stores.push({ name: s.name, provider, bytes: m.bytes, pricePerGbMonth: s.config?.eigen ? 0 : m.prijs ?? (offer ? cluster.gewonePrijs(s.name) : null), step: offer?.priceStep ?? null, archief: m.archief, oud: m.oud?.bytes != null ? { bytes: m.oud.bytes, kosten: m.oud.kosten } : null });
  }
  if (gemeten) try { cluster.setSettingRaw(MATEN, JSON.stringify(Object.fromEntries(cluster.stores.map((s) => [s.name, cluster.storeBytes.get(s.name)])))); } catch (e) { if (!isNotLeader(e)) throw e; }
  cluster.opslagMaten = stores;
  const naam = (id: string) => getAdapter(id)?.name ?? id, kaal = estimate(servers, stores, naam), now = Date.now();
  const verkeer = verkeerNu(cluster, now), tijdelijk = [...tijdelijkeKosten(cluster, now), ...dubbel.kosten], erbij: Erbij = verkeerErbij(verkeer);
  for (const t of tijdelijk) { const x = erbij.get(t.aanbieder) ?? {}; erbij.set(t.aanbieder, { ...x, tijdelijk: (x.tijdelijk ?? 0) + t.bedrag }); }
  const los = achtergebleven(cluster);
  for (const [id, bedrag] of los?.per ?? []) erbij.set(id, { ...erbij.get(id), los: bedrag });
  const e = metErbij(kaal, erbij, naam);
  // Wat de oude versies kosten: het verschil met een schatting zonder.
  const zonder = estimate(servers, stores.map((s) => ({ ...s, oud: null })), naam), som = (x: typeof e) => x.providers.reduce((a, p) => a + (p.storage ?? 0), 0);
  const archief = cluster.stores.flatMap((s, i) => { const p = stores[i].archief && stores[i].provider ? ophaalPrijs(cluster, stores[i].provider!, s.config.region ?? "") : null; return p === null ? [] : [p]; });
  const delen = {
    servers: servers.length, opslagen: stores.filter((s) => !cluster.cfg.stores.find((c) => c.name === s.name)?.eigen).length, verkeer, tijdelijk,
    oud: { bytes: stores.reduce((a, s) => a + (s.oud?.bytes ?? 0), 0), bedrag: som(kaal) - som(zonder), onbekend: cluster.stores.some((s) => cluster.storeBytes.get(s.name)?.oud?.bytes === null) },
    ophalen: archief.length ? Math.max(...archief) : null, los: los && { aantal: los.aantal, onbekend: los.onbekend },
    schijfOnbekend: servers.some((n) => n.schijfOnbekend),
  };
  const providers = await Promise.all(e.providers.map(async (p) => {
    const { spent, balance, uitleg } = await ditVerbruik(cluster, p.id, vers ? 60e3 : 3600e3, now);
    return { ...p, spent, balance, uitleg: uitleg ?? null, totNu: spent ?? schat(cluster, p, alle.filter((s) => s.provider === p.id), now) };
  }));
  const eigenPrijs = (() => { try { return JSON.parse(cluster.getSetting("cost_servers") || "{}") as Record<string, number>; } catch { return {}; } })();
  const opslag = opslagMaand(stores);
  const regels: Kostenregel[] = [
    ...servers.map((n) => {
      const node = nodes.find((x) => x.id === n.id);
      const sleutel = node ? `${node.provider}/${node.region}/${node.size}` : "";
      return { soort: "server" as const, id: n.id, naam: node ? place(node) : n.id, aanbieder: n.provider, maand: n.monthly, hoe: n.monthly === null ? "onbekend" as const : sleutel && eigenPrijs[sleutel] != null ? "eigen" as const : "prijslijst" as const };
    }),
    ...stores.map((s) => ({ soort: "opslag" as const, id: s.name, naam: s.name, aanbieder: s.provider ?? s.name, maand: opslag.get(s.name) ?? null, hoe: opslag.get(s.name) == null ? "onbekend" as const : "gemeten" as const, bytes: s.bytes })),
  ];
  cluster.costs = { delen, providers, total: e.total, complete: e.complete && !delen.schijfOnbekend, sleeping: cluster.getSetting("cluster_mode") === "sleeping", at: now, regels };
  onthoudSchijfMeer(cluster, servers);
  bewaarDag(cluster, servers, stores, now);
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
