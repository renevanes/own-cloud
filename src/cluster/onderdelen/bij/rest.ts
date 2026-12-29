/**
 * De vier aanbieders met een eenvoudige API (adapters/restaanbieders.ts): cloudscale.ch, DigitalOcean, Vultr en Akamai. Nagekeken 28-12-2026 op
 * cloudscale.ch/en/api/v1, docs.digitalocean.com/reference/api, vultr.com/api en techdocs.akamai.com/linode-api.
 * Hun prijzen zijn in dollars of Zwitserse frank; die laten we weg in plaats van er een euroteken voor te zetten.
 */
import { bekend, labelsVan, lijst, poorten, regel, teksten, tijdstip, type Band, type Haal, type Lees, type RuwOnderdeel, type Soort, type Stand } from "../soorten.js";

type Lezer = (haal: Haal, lees: Lees) => void;
/** Alle bladzijden: `volgende` geeft wat er achter het adres komt voor de volgende bladzijde, of niets. */
const blader = (haal: Haal, volgende: (j: any) => string) => async (pad: string, rijen: (j: any) => unknown) => {
  const uit: any[] = [];
  for (let na = "", n = 0; n < 100; n++) { const j = await haal(`${pad}${na ? `${pad.includes("?") ? "&" : "?"}${na}` : ""}`); uit.push(...lijst(rijen(j))); const door = volgende(j); if (!door || door === na) break; na = door; }
  return uit;
};
const aan = (soort: Soort, ...n: unknown[]): Band[] => n.flat().filter((x) => x !== null && x !== undefined && x !== "").map((x) => ({ soort, nummer: String(x) }));
const gbRam = (mb: unknown) => (Number(mb) > 0 ? Math.round(Number(mb) / 102.4) / 10 : null);

const cloudscale: Lezer = (haal, lees) => {
  const alle = async (pad: string) => lijst(await haal(pad)), basis = (x: any) => ({ nummer: String(x.uuid), naam: x.name || x.uuid, regio: x.zone?.slug ?? null, labels: labelsVan(x.tags), gemaakt: tijdstip(x.created_at), ruw: x });
  void lees("server", async () => (await alle("/servers")).map((s): RuwOnderdeel => {
    const a = lijst(s.interfaces).flatMap((i) => lijst(i.addresses).map((x) => ({ ...x, open: i.type === "public" })));
    return { ...basis(s), soort: "server", stand: s.status === "running" ? "aan" : s.status === "stopped" ? "uit" : "bezig", type: s.flavor?.slug, cpus: s.flavor?.vcpu_count, ramGb: s.flavor?.memory_gb, gb: lijst(s.volumes)[0]?.size_gb,
      aan: [...aan("schijf", lijst(s.volumes).map((v) => v.uuid)), ...aan("netwerk", lijst(s.interfaces).filter((i) => i.type !== "public").map((i) => i.network?.uuid))],
      feiten: bekend({ ipv4: a.filter((x) => x.open && x.version === 4).map((x) => x.address), ipv6: a.filter((x) => x.open && x.version === 6).map((x) => x.address), prive: a.filter((x) => !x.open).map((x) => x.address), besturing: s.image?.name, omgekeerd: teksten(a.map((x) => x.reverse_ptr)), "stand-daar": s.status }) };
  }));
  void lees("schijf", async () => (await alle("/volumes")).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: lijst(v.server_uuids).length ? "vast" : "los", type: v.type, gb: v.size_gb, aan: aan("server", lijst(v.server_uuids)) })));
  void lees("kopie", async () => (await alle("/volume-snapshots")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "available" ? "goed" : "bezig", gb: k.size_gb, aan: aan("schijf", k.source_volume?.uuid) })));
  void lees("adres", async () => (await alle("/floating-ips")).map((a): RuwOnderdeel => ({ ...basis(a), nummer: a.network, naam: String(a.network).replace(/\/(32|128)$/, ""), regio: a.region?.slug ?? null, soort: "adres", stand: a.server ? "vast" : "los", type: "Floating IP", aan: aan("server", a.server?.uuid),
    feiten: bekend({ [String(a.network).includes(":") ? "ipv6" : "ipv4"]: [String(a.network).replace(/\/(32|128)$/, "")], omgekeerd: teksten(a.reverse_ptr) }) })));
  void lees("netwerk", async () => (await alle("/networks")).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", feiten: bekend({ bereik: teksten(lijst(n.subnets).map((s) => s.cidr)) }) })));
};

const digitalocean: Lezer = (haal, lees) => {
  const alle = blader(haal, (j) => { const n = /[?&]page=(\d+)/.exec(j.links?.pages?.next ?? "")?.[1]; return n ? `page=${n}` : ""; });
  const basis = (x: any) => ({ nummer: String(x.id), naam: x.name || String(x.id), regio: x.region?.slug ?? x.region ?? null, labels: labelsVan(x.tags), gemaakt: tijdstip(x.created_at), ruw: x });
  void lees("server", async () => (await alle("/droplets?per_page=200", (j) => j.droplets)).map((s): RuwOnderdeel => {
    const ip = (v: "v4" | "v6", soort: string) => lijst(s.networks?.[v]).filter((n) => n.type === soort).map((n) => n.ip_address);
    return { ...basis(s), soort: "server", stand: s.status === "active" ? "aan" : s.status === "off" ? "uit" : "bezig", type: s.size_slug, cpus: s.vcpus, ramGb: gbRam(s.memory), gb: s.disk, aan: [...aan("schijf", lijst(s.volume_ids)), ...aan("netwerk", s.vpc_uuid)],
      feiten: bekend({ ipv4: ip("v4", "public"), ipv6: ip("v6", "public"), prive: ip("v4", "private"), besturing: teksten(s.image?.distribution, s.image?.name).join(" "), "back-ups": lijst(s.features).includes("backups"), "stand-daar": s.status }) };
  }));
  void lees("schijf", async () => (await alle("/volumes?per_page=200", (j) => j.volumes)).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: lijst(v.droplet_ids).length ? "vast" : "los", type: "Volume", gb: v.size_gigabytes, aan: aan("server", lijst(v.droplet_ids)), feiten: bekend({ omschrijving: v.description }) })));
  void lees("kopie", async () => (await alle("/snapshots?per_page=200", (j) => j.snapshots)).map((k): RuwOnderdeel => ({ ...basis(k), regio: lijst(k.regions)[0] ?? null, soort: "kopie", stand: "goed", gb: k.size_gigabytes, aan: aan(k.resource_type === "volume" ? "schijf" : "server", k.resource_id) })));
  void lees("adres", async () => (await alle("/reserved_ips?per_page=200", (j) => j.reserved_ips)).map((a): RuwOnderdeel => ({ ...basis(a), nummer: a.ip, naam: a.ip, soort: "adres", stand: a.droplet ? "vast" : "los", type: "Reserved IP", aan: aan("server", a.droplet?.id), feiten: { ipv4: [a.ip] } })));
  void lees("firewall", async () => (await alle("/firewalls?per_page=200", (j) => j.firewalls)).map((f): RuwOnderdeel => ({ ...basis(f), regio: null, soort: "firewall", stand: "goed", aan: aan("server", lijst(f.droplet_ids)),
    feiten: bekend({ regels: [...lijst(f.inbound_rules).map((r) => regel("in", true, r.protocol, r.ports === "0" ? "" : r.ports)), ...lijst(f.outbound_rules).map((r) => regel("uit", true, r.protocol, r.ports === "0" ? "" : r.ports))] }) })));
  void lees("netwerk", async () => (await alle("/vpcs?per_page=200", (j) => j.vpcs)).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", type: "VPC", feiten: bekend({ bereik: teksten(n.ip_range), omschrijving: n.description }) })));
  void lees("sleutel", async () => (await alle("/account/keys?per_page=200", (j) => j.ssh_keys)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "sleutel", stand: "goed", type: "SSH", feiten: bekend({ vingerafdruk: k.fingerprint }) })));
  void lees("dns", async () => (await alle("/domains?per_page=200", (j) => j.domains)).map((z): RuwOnderdeel => ({ ...basis(z), nummer: z.name, regio: null, soort: "dns", stand: "goed" })));
};

const vultr: Lezer = (haal, lees) => {
  const alle = blader(haal, (j) => (j.meta?.links?.next ? `cursor=${encodeURIComponent(j.meta.links.next)}` : ""));
  const basis = (x: any) => ({ nummer: String(x.id), naam: x.label || x.name || x.description || String(x.id), regio: x.region ?? null, labels: labelsVan(x.tags), gemaakt: tijdstip(x.date_created), ruw: x });
  void lees("server", async () => (await alle("/instances?per_page=500", (j) => j.instances)).map((s): RuwOnderdeel => ({ ...basis(s), soort: "server", stand: s.status === "pending" ? "bezig" : s.power_status === "running" ? "aan" : "uit", type: s.plan, cpus: s.vcpu_count, ramGb: gbRam(s.ram), gb: s.disk,
    aan: aan("firewall", s.firewall_group_id), feiten: bekend({ ipv4: teksten(s.main_ip), ipv6: teksten(s.v6_main_ip), prive: teksten(s.internal_ip), besturing: s.os, "back-ups": lijst(s.features).includes("auto_backups"), "stand-daar": teksten(s.status, s.power_status).join(", ") }) })));
  void lees("schijf", async () => (await alle("/blocks?per_page=500", (j) => j.blocks)).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: v.attached_to_instance ? "vast" : "los", type: v.block_type, gb: v.size_gb, aan: aan("server", v.attached_to_instance) })));
  void lees("kopie", async () => (await alle("/snapshots?per_page=500", (j) => j.snapshots)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "complete" ? "goed" : "bezig", gb: k.size ? Math.round(k.size / 1e9) : null })));
  void lees("adres", async () => (await alle("/reserved-ips?per_page=500", (j) => j.reserved_ips)).map((a): RuwOnderdeel => ({ ...basis(a), naam: a.subnet, soort: "adres", stand: a.instance_id ? "vast" : "los", type: "Reserved IP", aan: aan("server", a.instance_id), feiten: bekend({ [a.ip_type === "v6" ? "ipv6" : "ipv4"]: [a.subnet], omschrijving: a.label }) })));
  void lees("firewall", async () => (await alle("/firewalls?per_page=500", (j) => j.firewall_groups)).map((f): RuwOnderdeel => ({ ...basis(f), soort: "firewall", stand: "goed" })));
  void lees("netwerk", async () => (await alle("/vpcs?per_page=500", (j) => j.vpcs)).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", type: "VPC", feiten: bekend({ bereik: teksten(n.v4_subnet && `${n.v4_subnet}/${n.v4_subnet_mask}`) }) })));
  void lees("sleutel", async () => (await alle("/ssh-keys?per_page=500", (j) => j.ssh_keys)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "sleutel", stand: "goed", type: "SSH" })));
};

const akamai: Lezer = (haal, lees) => {
  const alle = blader(haal, (j) => (j.page < j.pages ? `page=${j.page + 1}` : "")), data = (j: any) => j.data;
  const basis = (x: any) => ({ nummer: String(x.id), naam: x.label || String(x.id), regio: x.region ?? null, labels: labelsVan(x.tags), gemaakt: tijdstip(x.created ? `${x.created}Z` : null), ruw: x });
  void lees("server", async () => (await alle("/linode/instances?page_size=500", data)).map((s): RuwOnderdeel => ({ ...basis(s), soort: "server", stand: s.status === "running" ? "aan" : s.status === "offline" ? "uit" : "bezig", type: s.type, cpus: s.specs?.vcpus, ramGb: gbRam(s.specs?.memory), gb: s.specs?.disk ? Math.round(s.specs.disk / 1024) : null,
    aan: aan("adres", lijst(s.ipv4)), feiten: bekend({ ipv4: lijst(s.ipv4).filter((a) => !/^192\.168\./.test(a)), ipv6: teksten(String(s.ipv6 ?? "").replace(/\/\d+$/, "")), prive: lijst(s.ipv4).filter((a) => /^192\.168\./.test(a)), besturing: s.image, "back-ups": s.backups?.enabled, versleuteld: s.disk_encryption ? s.disk_encryption === "enabled" : undefined, "stand-daar": s.status }) })));
  void lees("schijf", async () => (await alle("/volumes?page_size=500", data)).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: v.linode_id ? "vast" : "los", type: "Block Storage", gb: v.size, aan: aan("server", v.linode_id), feiten: bekend({ versleuteld: v.encryption ? v.encryption === "enabled" : undefined, "stand-daar": v.status }) })));
  void lees("kopie", async () => (await alle("/images?page_size=500", data)).filter((k) => !k.is_public).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "available" ? "goed" : "bezig", type: "Image", gb: k.size ? Math.round(k.size / 1024) : null })));
  void lees("adres", async () => (await alle("/networking/ips?page_size=500", data)).filter((a) => a.public && a.type === "ipv4").map((a): RuwOnderdeel => ({ ...basis(a), nummer: a.address, naam: a.address, soort: "adres", stand: a.linode_id ? "vast" : "los", type: "IPv4", aan: aan("server", a.linode_id), feiten: bekend({ ipv4: [a.address], omgekeerd: teksten(a.rdns) }) })));
  void lees("firewall", async () => (await alle("/networking/firewalls?page_size=500", data)).map((f): RuwOnderdeel => ({ ...basis(f), soort: "firewall", stand: f.status === "enabled" ? "goed" : "uit", aan: aan("server", lijst(f.entities).filter((e) => e.type === "linode").map((e) => e.id)),
    feiten: bekend({ regels: [...lijst(f.rules?.inbound).map((r) => regel("in", r.action === "ACCEPT", r.protocol, r.ports)), ...lijst(f.rules?.outbound).map((r) => regel("uit", r.action === "ACCEPT", r.protocol, r.ports)),
      ...(f.rules?.inbound_policy ? [regel("in", f.rules.inbound_policy === "ACCEPT")] : []), ...(f.rules?.outbound_policy ? [regel("uit", f.rules.outbound_policy === "ACCEPT")] : [])] }) })));
  void lees("netwerk", async () => (await alle("/vpcs?page_size=100", data)).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", type: "VPC", feiten: bekend({ bereik: teksten(lijst(n.subnets).map((s) => s.ipv4)) }) })));
  void lees("sleutel", async () => (await alle("/profile/sshkeys?page_size=500", data)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "sleutel", stand: "goed", type: "SSH" })));
  void lees("dns", async () => (await alle("/domains?page_size=500", data)).map((z): RuwOnderdeel => ({ ...basis(z), naam: z.domain, soort: "dns", stand: z.status === "active" ? "goed" : "uit" })));
};

export const REST: Record<string, Lezer> = { cloudscale, digitalocean, vultr, akamai };

/** IONOS: docs.ionos.com/cloud/api-reference/cloud-api-v6. Een server staat in een eigen datacenter; dat is bij je cloud ook zijn nummer. */
export function leesIonos(haal: Haal, lees: Lees) {
  const items = async (pad: string) => { const uit: any[] = []; for (let vanaf = 0; ; vanaf += 200) { const l = lijst((await haal(`${pad}${pad.includes("?") ? "&" : "?"}limit=200&offset=${vanaf}`)).items); uit.push(...l); if (l.length < 200) return uit; } };
  const datacenters = items("/datacenters?depth=1"); datacenters.catch(() => {});
  const vanCloud = (d: any) => /^eigen-cloud cluster=(\S+) node=(\S+)/.exec(d.properties?.description ?? "");
  const basis = (x: any, plek?: string) => ({ naam: x.properties?.name || x.id, regio: String(plek ?? x.properties?.location ?? "").replace("/", "-") || null, gemaakt: tijdstip(x.metadata?.createdDate), ruw: x });
  const per = async <T>(f: (d: any) => Promise<T[]>) => (await Promise.all((await datacenters).map(f))).flat();
  const nummer = (d: any, s: string) => (vanCloud(d) ? d.id : `${d.id}/${s}`);
  void lees("server", () => per(async (d) => (await items(`/datacenters/${d.id}/servers?depth=3`)).map((s): RuwOnderdeel => {
    const m = vanCloud(d), p = s.properties ?? {}, vols = lijst(s.entities?.volumes?.items);
    return { ...basis(s, d.properties?.location), soort: "server", nummer: nummer(d, s.id), stand: p.vmState === "RUNNING" ? "aan" : p.vmState === "SHUTOFF" || p.vmState === "INACTIVE" ? "uit" : "bezig", type: teksten(p.type, p.cpuFamily).join(" "), cpus: p.cores, ramGb: gbRam(p.ram), gb: vols[0]?.properties?.size,
      labels: m ? { cluster: m[1], node: m[2] } : {}, aan: aan("schijf", vols.map((v) => `${d.id}/${v.id}`)),
      feiten: bekend({ ipv4: teksten(lijst(s.entities?.nics?.items).map((n) => lijst(n.properties?.ips))), datacenter: d.properties?.name, "stand-daar": p.vmState }) };
  })));
  void lees("schijf", () => per(async (d) => (await items(`/datacenters/${d.id}/volumes?depth=1`)).map((v): RuwOnderdeel => { const p = v.properties ?? {}; return { ...basis(v, d.properties?.location), soort: "schijf", nummer: `${d.id}/${v.id}`, stand: p.bootServer || p.deviceNumber ? "vast" : "los", type: p.type, gb: p.size, aan: p.bootServer ? aan("server", nummer(d, p.bootServer)) : [], feiten: bekend({ start: p.bootServer ? true : undefined }) }; })));
  void lees("kopie", async () => (await items("/snapshots?depth=1")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", nummer: k.id, stand: "goed", gb: k.properties?.size, feiten: bekend({ omschrijving: k.properties?.description }) })));
  void lees("adres", async () => { const dcs = await datacenters; return (await items("/ipblocks?depth=1")).map((b): RuwOnderdeel => {
    const p = b.properties ?? {}, wie = lijst(p.ipConsumers).filter((c) => c.serverId), m = /^eigen-cloud (\S+) (\S+)$/.exec(p.name ?? "");
    return { ...basis(b), naam: lijst(p.ips).join(", ") || p.name || b.id, soort: "adres", nummer: b.id, stand: wie.length || lijst(p.ipConsumers).length ? "vast" : "los", type: "IPv4", labels: m ? { cluster: m[1], node: m[2] } : {},
      aan: aan("server", wie.map((c) => { const d = dcs.find((x) => x.id === c.datacenterId); return d ? nummer(d, c.serverId) : null; })), feiten: bekend({ ipv4: lijst(p.ips), omschrijving: p.name }) };
  }); });
}
