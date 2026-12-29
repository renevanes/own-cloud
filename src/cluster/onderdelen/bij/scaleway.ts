/** Scaleway: scaleway.com/en/developers/api, Instance v1, Block Storage v1 en IPAM (nagekeken 28-12-2026). Alles staat per zone; mag de sleutel iets niet zien, dan is dat overal zo. */
import { bekend, labelsVan, lijst, regel, teksten, tijdstip, type Band, type Haal, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const STAND: Record<string, Stand> = { running: "aan", stopped: "uit", "stopped in place": "uit", starting: "bezig", stopping: "bezig", locked: "fout" };
const gb = (n: unknown) => (Number(n) > 0 ? Math.round(Number(n) / 1e9) : null);

export async function leesScaleway(haal: Haal, lees: Lees, zones: readonly string[]) {
  for (const zone of zones) {
    const inst = `/instance/v1/zones/${zone}`, blok = `/block/v1/zones/${zone}`;
    const alle = async (pad: string, naam: string, perBlad: string) => {
      const uit: any[] = [];
      for (let blad = 1; ; blad++) { const l = lijst((await haal(`${pad}${pad.includes("?") ? "&" : "?"}${perBlad}=100&page=${blad}`))[naam]); uit.push(...l); if (l.length < 100) return uit; }
    };
    const basis = (x: any) => ({ nummer: `${zone}/${x.id}`, naam: x.name || x.id, regio: zone, labels: labelsVan(x.tags), gemaakt: tijdstip(x.creation_date ?? x.created_at), ruw: x });
    void lees("server", async () => (await alle(`${inst}/servers`, "servers", "per_page")).map((s): RuwOnderdeel => {
      const adressen = lijst(s.public_ips), vols = Object.values((s.volumes ?? {}) as Record<string, any>), beeld = s.image?.name;
      const eigen = lijst(s.tags).some((t) => String(t).startsWith("bewaard:"));
      return {
        ...basis(s), labels: { ...labelsVan(lijst(s.tags).map((t) => String(t).replace("bewaard:", ""))), ...(eigen ? { bewaard: "ja" } : {}) }, soort: "server", stand: STAND[s.state] ?? "bezig", type: s.commercial_type, gb: gb(vols[0]?.size),
        aan: [...vols.map((v): Band => ({ soort: "schijf", nummer: `${zone}/${v.id}` })), ...adressen.map((a): Band => ({ soort: "adres", nummer: `${zone}/${a.id}` })), ...(s.security_group?.id ? [{ soort: "firewall" as const, nummer: `${zone}/${s.security_group.id}` }] : []),
          ...lijst(s.private_nics).map((n): Band => ({ soort: "netwerk", nummer: n.private_network_id }))],
        feiten: bekend({ ipv4: adressen.filter((a) => a.family !== "inet6").map((a) => a.address), ipv6: adressen.filter((a) => a.family === "inet6").map((a) => a.address), prive: teksten(s.private_ip), besturing: beeld,
          beveiligd: s.protected, "stand-daar": teksten(s.state, s.state_detail).join(", ") }),
      };
    }), zone);
    void lees("adres", async () => (await alle(`${inst}/ips`, "ips", "per_page")).map((a): RuwOnderdeel => ({ ...basis(a), naam: a.address ?? a.prefix, soort: "adres", stand: a.server ? "vast" : "los", type: a.type === "routed_ipv6" ? "IPv6" : "IPv4",
      aan: a.server ? [{ soort: "server", nummer: `${zone}/${a.server.id}` }] : [], feiten: bekend({ [a.type === "routed_ipv6" ? "ipv6" : "ipv4"]: teksten(a.address ?? a.prefix), omgekeerd: teksten(a.reverse) }) })), zone);
    void lees("firewall", async () => (await alle(`${inst}/security_groups`, "security_groups", "per_page")).map((g): RuwOnderdeel => ({ ...basis(g), soort: "firewall", stand: "goed", type: "Security group",
      aan: lijst(g.servers).map((s) => ({ soort: "server", nummer: `${zone}/${s.id}` })),
      feiten: bekend({ omschrijving: g.description, regels: teksten(g.inbound_default_policy && regel("in", g.inbound_default_policy === "accept"), g.outbound_default_policy && regel("uit", g.outbound_default_policy === "accept")) }) })), zone);
    void lees("schijf", async () => (await alle(`${blok}/volumes`, "volumes", "page_size")).map((v): RuwOnderdeel => {
      const wie = lijst(v.references).filter((r) => /server/.test(r.product_resource_type ?? "")).map((r) => r.product_resource_id);
      return { ...basis(v), soort: "schijf", stand: v.status === "in_use" || wie.length ? "vast" : v.status === "available" ? "los" : v.status === "error" ? "fout" : "bezig", type: v.type, gb: gb(v.size),
        aan: wie.map((id) => ({ soort: "server", nummer: `${zone}/${id}` })), feiten: bekend({ snelheid: v.specs?.perf_iops ? `${v.specs.perf_iops} IOPS` : null, versleuteld: v.kms_key_id ? true : undefined, "stand-daar": v.status }) };
    }), zone);
    void lees("kopie", async () => (await alle(`${blok}/snapshots`, "snapshots", "page_size")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "available" || k.status === "in_use" ? "goed" : k.status === "error" ? "fout" : "bezig", gb: gb(k.size),
      aan: k.parent_volume?.id ? [{ soort: "schijf", nummer: `${zone}/${k.parent_volume.id}` }] : [], feiten: bekend({ bron: k.parent_volume?.name, "stand-daar": k.status }) })), zone);
  }
  void lees("sleutel", async () => lijst((await haal("/iam/v1alpha1/ssh-keys?page_size=100")).ssh_keys).map((k): RuwOnderdeel => ({ soort: "sleutel", nummer: k.id, naam: k.name || k.id, stand: k.disabled ? "uit" : "goed", type: "SSH", gemaakt: tijdstip(k.created_at), ruw: k,
    feiten: bekend({ vingerafdruk: k.fingerprint }) })));
  for (const regio of [...new Set(zones.map((z) => z.replace(/-\d+$/, "")))])
    void lees("netwerk", async () => lijst((await haal(`/vpc/v2/regions/${regio}/private-networks?page_size=100`)).private_networks).map((n): RuwOnderdeel => ({ soort: "netwerk", nummer: n.id, naam: n.name || n.id, regio, stand: "goed", labels: labelsVan(n.tags), gemaakt: tijdstip(n.created_at), ruw: n,
      feiten: bekend({ bereik: teksten(lijst(n.subnets).map((s) => (typeof s === "string" ? s : s.subnet))) }) })), regio);
  leesScalewayDns(haal, lees);
}

export function leesScalewayDns(haal: Haal, lees: Lees) {
  void lees("dns", async () => Promise.all(lijst((await haal("/domain/v2beta1/dns-zones?page_size=100")).dns_zones).map(async (z): Promise<RuwOnderdeel> => {
    const naam = z.subdomain ? `${z.subdomain}.${z.domain}` : z.domain, r = lijst((await haal(`/domain/v2beta1/dns-zones/${encodeURIComponent(naam)}/records?page_size=200`)).records);
    return { soort: "dns", nummer: naam, naam, stand: z.status === "active" ? "goed" : "bezig", ruw: { ...z, records: r },
      feiten: bekend({ naamservers: teksten(z.ns), records: r.map((x) => `${x.name || "@"} ${x.type} ${x.data}`.slice(0, 300)), "stand-daar": z.status }) };
  })));
}
