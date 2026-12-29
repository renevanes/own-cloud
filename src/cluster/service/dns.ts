/** De DNS: welke adressen erin horen en ze bijwerken bij de aanbieders. */
import { adresRegels, bereikbaar } from "../adresvolgt.js";
import { domain } from "../../adres.js";
import { makeDns } from "../dns.js";
import * as health from "../../health.js";
import { zetMailnamen } from "../../mailprogramma/dns.js";
import type { ClusterService } from "../service.js";

/** De adressen die in de DNS horen: wie al een tijdje niets laat horen, gaat eruit en komt vanzelf terug. */
export function dnsAdressen(cluster: ClusterService) {
  const data = cluster.nodes("status = 'ready' AND kind = 'data'");
  return ips(cluster, bereikbaar(data, cluster.self.id, cluster.raft.status().leaderSince ?? null, (id) => cluster.raft.peers.get(id)?.lastContact));
}

export function ips(cluster: ClusterService, ready = cluster.nodes("status = 'ready' AND kind = 'data'")) {
  return {
    ips4: [...new Set(ready.map((n) => n.ipv4).filter((x): x is string => !!x))].sort(),
    ips6: [...new Set(ready.map((n) => n.ipv6).filter((x): x is string => !!x))].sort(),
  };
}

const laatste = new WeakMap<ClusterService, Promise<void>>();

/**
 * Zet alle verwachte records (A/AAAA, MX, SPF, DKIM, DMARC) bij elke DNS-aanbieder. `alles`: ook wat er al goed hoort te staan.
 * Altijd één tegelijk: kijken twee rondes tegelijk wat er bij OVHcloud staat, dan zetten ze allebei hetzelfde adres erbij en staat het er dubbel.
 */
export function syncDns(cluster: ClusterService, alles = false): Promise<void> {
  const klaar = (laatste.get(cluster) ?? Promise.resolve()).catch(() => {}).then(() => zetDns(cluster, alles));
  laatste.set(cluster, klaar);
  return klaar;
}

async function zetDns(cluster: ClusterService, alles: boolean) {
  if (!cluster.cfg.dns.length || !domain()) { cluster.dnsDirty = false; return; }
  const ips = cluster.dnsAdressen(), gezet = cluster.dnsGezet;
  if (!ips.ips4.length) return;
  cluster.dnsStand = JSON.stringify(ips);
  gezet.leiderSinds(cluster.raft.status().leaderSince ?? null);
  let fout: unknown = null;
  const bij = cluster.cfg.dns.map((conf) => ({ conf, d: gezet.bijAanbieder(makeDns(conf), JSON.stringify([domain(), conf]), alles) }));
  for (const { conf, d } of bij) {
    try {
      const regels = conf.alleenAdressen ? adresRegels(ips, conf.naam) : health.expectedRecords(ips);
      await d.setAll(await Promise.all(regels.map(async (rec) => { const r = await health.mergeApexTxt(rec); return { sub: r.sub, type: r.type, values: r.values, ttl: r.ttl }; })));
    } catch (e) {
      fout = e;
      // Er komt vanzelf een nieuwe poging, maar niet elke keer een regel erbij.
      if (cluster.due(`dnsFout:${d.name}`, 3600e3)) cluster.event("dns", `DNS bij ${d.name} bijwerken mislukt: ${(e as Error).message}`, "warn");
    }
  }
  await zetMailnamen(bij.filter((x) => !x.conf.alleenAdressen).map((x) => x.d), domain()!, ips).catch((e) => console.error("DNS voor mailprogramma's:", (e as Error).message));
  gezet.mis = fout ? gezet.mis + 1 : 0;
  if (!fout) {
    if (cluster.dnsDirty) cluster.event("dns", `DNS bijgewerkt: ${ips.ips4.join(", ")}`);
    cluster.dnsDirty = false;
  }
  cluster.dnsNa = fout ? Date.now() + gezet.wacht(fout) : 0;
}
