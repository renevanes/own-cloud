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

/** Publiceert alle verwachte records (A/AAAA, MX, SPF, DKIM, DMARC) bij elke DNS-aanbieder. */
export async function syncDns(cluster: ClusterService) {
  if (!cluster.cfg.dns.length || !domain()) { cluster.dnsDirty = false; return; }
  const ips = cluster.dnsAdressen();
  if (!ips.ips4.length) return;
  cluster.dnsStand = JSON.stringify(ips);
  let ok = true;
  for (const conf of cluster.cfg.dns) {
    const d = makeDns(conf);
    try {
      for (const rec of conf.alleenAdressen ? adresRegels(ips, conf.naam) : health.expectedRecords(ips)) {
        const r = await health.mergeApexTxt(rec);
        await d.setRecords(r.sub, r.type, r.values, r.ttl);
      }
    } catch (e) {
      ok = false;
      // Elke minuut een nieuwe poging, maar niet elke minuut een regel erbij.
      if (cluster.due(`dnsFout:${d.name}`, 3600e3)) cluster.event("dns", `DNS bij ${d.name} bijwerken mislukt: ${(e as Error).message}`, "warn");
    }
  }
  await zetMailnamen(cluster.cfg.dns.filter((c) => !c.alleenAdressen).map(makeDns), domain()!, ips).catch((e) => console.error("DNS voor mailprogramma's:", (e as Error).message));
  if (ok) {
    if (cluster.dnsDirty) cluster.event("dns", `DNS bijgewerkt: ${ips.ips4.join(", ")}`);
    cluster.dnsDirty = false;
  }
  cluster.dnsNa = ok ? 0 : Date.now() + 60_000;
}
