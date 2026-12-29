/** Hetzner Cloud: docs.hetzner.cloud/reference/cloud (nagekeken 28-12-2026). `location` staat sinds juli 2026 op de server zelf, `assignee` sinds oktober op een schijf. */
import { bekend, labelsVan, lijst, regel, teksten, tijdstip, type Haal, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const STAND: Record<string, Stand> = { running: "aan", off: "uit", initializing: "bezig", starting: "bezig", stopping: "bezig", migrating: "bezig", rebuilding: "bezig", deleting: "bezig", unknown: "fout" };
const prijs = (l: unknown, plek: unknown) => { const p = lijst(l).find((x) => x.location === plek)?.price_monthly?.gross; return Number(p) > 0 ? Math.round(Number(p) * 100) / 100 : null; };

export async function leesHetzner(haal: Haal, lees: Lees) {
  const alle = async (pad: string, naam = pad.split("?")[0]) => {
    const uit: any[] = [];
    for (let blad: number | null = 1; blad;) { const j: any = await haal(`/${pad}${pad.includes("?") ? "&" : "?"}per_page=50&page=${blad}`); uit.push(...lijst(j[naam])); blad = j.meta?.pagination?.next_page ?? null; }
    return uit;
  };
  const basis = (x: any) => ({ nummer: String(x.id), naam: x.name || String(x.id), labels: labelsVan(x.labels), gemaakt: tijdstip(x.created), ruw: x });
  void lees("server", async () => (await alle("servers")).map((s): RuwOnderdeel => {
    const plek = s.location?.name ?? s.datacenter?.location?.name ?? null;
    return {
      ...basis(s), soort: "server", regio: plek, stand: STAND[s.status] ?? "fout", type: s.server_type?.name, cpus: s.server_type?.cores, ramGb: s.server_type?.memory, gb: s.primary_disk_size,
      maand: prijs(s.server_type?.prices, plek),
      aan: [...lijst(s.volumes).map((n) => ({ soort: "schijf" as const, nummer: String(n) })), ...lijst(s.public_net?.firewalls).map((f) => ({ soort: "firewall" as const, nummer: String(f.id) })),
        ...lijst(s.private_net).map((n) => ({ soort: "netwerk" as const, nummer: String(n.network) }))],
      feiten: bekend({ ipv4: teksten(s.public_net?.ipv4?.ip), ipv6: teksten(s.public_net?.ipv6?.ip), prive: teksten(lijst(s.private_net).map((n) => n.ip)), omgekeerd: teksten(s.public_net?.ipv4?.dns_ptr),
        datacenter: s.location?.city ?? s.datacenter?.description, besturing: s.image?.description ?? s.image?.name, beveiligd: s.protection?.delete, "back-ups": !!s.backup_window, "stand-daar": s.status,
        "verkeer-inbegrepen": s.included_traffic ? `${Math.round(s.included_traffic / 1024 ** 4)} TB` : null }),
    };
  }));
  void lees("schijf", async () => (await alle("volumes")).map((v): RuwOnderdeel => {
    const wie = v.assignee?.type === "server" ? v.assignee.id : v.server;
    return { ...basis(v), soort: "schijf", regio: v.location?.name, stand: wie ? "vast" : "los", type: "Volume", gb: v.size, aan: wie ? [{ soort: "server", nummer: String(wie) }] : [],
      feiten: bekend({ start: false, beveiligd: v.protection?.delete, "stand-daar": v.status }) };
  }));
  void lees("kopie", async () => (await alle("images?type=snapshot&type=backup", "images")).map((i): RuwOnderdeel => ({
    ...basis(i), naam: i.description || i.name || String(i.id), soort: "kopie", stand: "goed", type: i.type, gb: i.image_size, aan: i.created_from?.id ? [{ soort: "server", nummer: String(i.created_from.id) }] : [],
    feiten: bekend({ beveiligd: i.protection?.delete, "stand-daar": i.status, bron: i.created_from?.name }),
  })));
  for (const [pad, vast] of [["primary_ips", false], ["floating_ips", true]] as const) void lees("adres", async () => (await alle(pad)).map((a): RuwOnderdeel => {
    const wie = vast ? a.server : a.assignee_type === "server" ? a.assignee_id : null, bezet = vast ? !!a.server : !!a.assignee_id;
    return { ...basis(a), naam: a.ip, soort: "adres", regio: a.location?.name ?? a.home_location?.name ?? a.datacenter?.location?.name, stand: bezet ? "vast" : "los", type: vast ? "Floating IP" : "Primary IP",
      aan: wie ? [{ soort: "server", nummer: String(wie) }] : [],
      feiten: bekend({ [a.type === "ipv6" ? "ipv6" : "ipv4"]: [a.ip], omgekeerd: teksten(lijst(a.dns_ptr).map((d) => d.dns_ptr)), beveiligd: a.protection?.delete, "wis-mee": a.auto_delete, omschrijving: a.name }) };
  }));
  void lees("netwerk", async () => (await alle("networks")).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", aan: lijst(n.servers).map((s) => ({ soort: "server", nummer: String(s) })),
    feiten: bekend({ bereik: teksten(n.ip_range, lijst(n.subnets).map((s) => s.ip_range)), beveiligd: n.protection?.delete }) })));
  void lees("firewall", async () => (await alle("firewalls")).map((f): RuwOnderdeel => ({ ...basis(f), soort: "firewall", stand: "goed",
    aan: lijst(f.applied_to).flatMap((a) => (a.server ? [a.server] : lijst(a.applied_to_resources).flatMap((r) => (r.server ? [r.server] : [])))).map((s) => ({ soort: "server", nummer: String(s.id) })),
    feiten: bekend({ regels: lijst(f.rules).map((r) => regel(r.direction === "in" ? "in" : "uit", true, r.protocol, r.port)) }) })));
  void lees("sleutel", async () => (await alle("ssh_keys")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "sleutel", stand: "goed", type: "SSH", feiten: bekend({ vingerafdruk: k.fingerprint }) })));
  void lees("overig", async () => (await alle("load_balancers")).map((b): RuwOnderdeel => ({ ...basis(b), soort: "overig", regio: b.location?.name, stand: "aan", type: `Load balancer ${b.load_balancer_type?.name ?? ""}`.trim(),
    maand: prijs(b.load_balancer_type?.prices, b.location?.name), feiten: bekend({ ipv4: teksten(b.public_net?.ipv4?.ip), ipv6: teksten(b.public_net?.ipv6?.ip) }),
    aan: lijst(b.targets).flatMap((t) => (t.server ? [{ soort: "server" as const, nummer: String(t.server.id) }] : [])) })));
  leesHetznerDns(haal, lees);
}

/** De zones staan sinds eind 2025 in dezelfde API. De regels haalt de cloud er per zone bij. */
export function leesHetznerDns(haal: Haal, lees: Lees) {
  void lees("dns", async () => Promise.all(lijst((await haal("/zones?per_page=50")).zones).map(async (z): Promise<RuwOnderdeel> => {
    const r = lijst((await haal(`/zones/${z.id}/rrsets?per_page=100`)).rrsets);
    return { soort: "dns", nummer: String(z.id), naam: z.name, stand: "goed", labels: labelsVan(z.labels), gemaakt: tijdstip(z.created), ruw: { ...z, rrsets: r },
      feiten: bekend({ naamservers: teksten(z.authoritative_nameservers?.assigned), records: r.map((x) => `${x.name} ${x.type} ${lijst(x.records).map((y) => y.value).join(", ")}`.slice(0, 300)), beveiligd: z.protection?.delete }) };
  })));
}
