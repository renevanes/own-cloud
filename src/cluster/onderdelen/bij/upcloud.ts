/** UpCloud: developers.upcloud.com/1.3 (nagekeken 28-12-2026). De lijst met schijven zegt niet waar ze aan hangen; dat staat bij de server. */
import { bekend, labelsVan, lijst, poorten, regel, teksten, tijdstip, type Band, type Haal, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const STAND: Record<string, Stand> = { started: "aan", stopped: "uit", maintenance: "bezig", error: "fout" };
const ja = (x: unknown) => (x === "yes" || x === "on" || x === true ? true : x === "no" || x === "off" || x === false ? false : undefined);

export async function leesUpcloud(haal: Haal, lees: Lees) {
  const servers: any[] = [];
  /** Zonder de servers weten we niet of een schijf ergens aan hangt. */
  let gelezen = false;
  await lees("server", async () => { const l = await Promise.all(lijst((await haal("/server")).servers?.server).map(async (kort): Promise<RuwOnderdeel> => {
    const s = (await haal(`/server/${kort.uuid}`)).server ?? kort, adressen = lijst(s.ip_addresses?.ip_address), schijven = lijst(s.storage_devices?.storage_device), hoofd = schijven.find((d) => d.boot_disk === "1") ?? schijven[0];
    const regels = await haal(`/server/${kort.uuid}/firewall_rule`).then((j) => lijst(j.firewall_rules?.firewall_rule), () => []);
    servers.push(s);
    const netten = [...new Set(lijst(s.networking?.interfaces?.interface).filter((i) => i.type === "private").map((i) => String(i.network)))];
    return {
      soort: "server", nummer: s.uuid, naam: s.title || s.hostname, regio: s.zone, stand: STAND[s.state] ?? "fout", type: s.plan, cpus: Number(s.core_number) || null, ramGb: s.memory_amount ? Math.round(s.memory_amount / 102.4) / 10 : null,
      gb: hoofd?.storage_size ?? null, gemaakt: tijdstip(s.created), labels: labelsVan(s.labels?.label), ruw: { ...s, firewall_rules: regels },
      aan: [...schijven.filter((d) => d.type === "disk").map((d): Band => ({ soort: "schijf", nummer: d.storage })), ...adressen.filter((a) => a.access === "public").map((a): Band => ({ soort: "adres", nummer: a.address })),
        ...netten.map((n): Band => ({ soort: "netwerk", nummer: n }))],
      feiten: bekend({ ipv4: adressen.filter((a) => a.access === "public" && a.family === "IPv4").map((a) => a.address), ipv6: adressen.filter((a) => a.access === "public" && a.family === "IPv6").map((a) => a.address),
        prive: adressen.filter((a) => a.access !== "public").map((a) => a.address), firewall: ja(s.firewall), "back-ups": s.simple_backup ? s.simple_backup !== "no" : undefined, "stand-daar": s.state,
        regels: regels.map((r) => regel(r.direction === "in" ? "in" : "uit", r.action === "accept", teksten(r.family, r.protocol).join(" "), poorten(r.destination_port_start, r.destination_port_end))) }),
    };
  })); gelezen = true; return l; });
  const vanSchijf = (id: string) => servers.find((s) => lijst(s.storage_devices?.storage_device).some((d) => d.storage === id));
  void lees("schijf", async () => lijst((await haal("/storage/private")).storages?.storage).filter((d) => d.type === "normal").map((d): RuwOnderdeel => {
    const s = vanSchijf(d.uuid), plek = lijst(s?.storage_devices?.storage_device).find((x) => x.storage === d.uuid);
    return { soort: "schijf", nummer: d.uuid, naam: d.title, regio: d.zone, stand: s ? "vast" : d.state !== "online" ? "bezig" : gelezen ? "los" : undefined, type: d.tier, gb: d.size, gemaakt: tijdstip(d.created), labels: labelsVan(d.labels), ruw: d,
      aan: s ? [{ soort: "server", nummer: s.uuid }] : [], feiten: bekend({ versleuteld: ja(d.encrypted), start: plek ? plek.boot_disk === "1" : undefined, "stand-daar": d.state }) };
  }));
  void lees("kopie", async () => lijst((await haal("/storage/backup")).storages?.storage).map((d): RuwOnderdeel => ({ soort: "kopie", nummer: d.uuid, naam: d.title, regio: d.zone, stand: d.state === "online" ? "goed" : "bezig", gb: d.size,
    gemaakt: tijdstip(d.created), labels: labelsVan(d.labels), ruw: d, aan: d.origin ? [{ soort: "schijf", nummer: d.origin }] : [], feiten: bekend({ versleuteld: ja(d.encrypted), "stand-daar": d.state }) })));
  void lees("adres", async () => lijst((await haal("/ip_address")).ip_addresses?.ip_address).filter((a) => a.access === "public").map((a): RuwOnderdeel => ({
    soort: "adres", nummer: a.address, naam: a.address, regio: a.zone, stand: a.server ? "vast" : "los", type: ja(a.floating) ? "Floating IP" : a.family, ruw: a, aan: a.server ? [{ soort: "server", nummer: a.server }] : [],
    feiten: bekend({ [a.family === "IPv6" ? "ipv6" : "ipv4"]: [a.address], omgekeerd: teksten(a.ptr_record), "wis-mee": a.release_policy === "release" ? true : undefined }),
  })));
  void lees("netwerk", async () => lijst((await haal("/network/private")).networks?.network).map((n): RuwOnderdeel => ({ soort: "netwerk", nummer: n.uuid, naam: n.name || n.uuid, regio: n.zone, stand: "goed", labels: labelsVan(n.labels), ruw: n,
    aan: lijst(n.servers?.server).map((s) => ({ soort: "server", nummer: s.uuid })), feiten: bekend({ bereik: lijst(n.ip_networks?.ip_network).map((x) => x.address) }) })));
  void lees("opslag", async () => lijst(await haal("/object-storage-2")).map((o): RuwOnderdeel => ({ soort: "opslag", nummer: o.uuid, naam: o.name || o.uuid, regio: o.region, stand: o.operational_state === "running" ? "goed" : "bezig", type: "Object Storage",
    gemaakt: tijdstip(o.created_at), labels: labelsVan(o.labels), ruw: o, feiten: bekend({ adres: teksten(lijst(o.endpoints).map((e) => e.domain_name)), "stand-daar": o.operational_state }) })));
  for (const [pad, type] of [["/load-balancer", "Load balancer"], ["/database", "Database"], ["/kubernetes", "Kubernetes"]] as const)
    void lees("overig", async () => lijst(await haal(pad)).map((x): RuwOnderdeel => ({ soort: "overig", nummer: x.uuid, naam: x.name || x.title || x.uuid, regio: x.zone, stand: "aan", type: `${type} ${x.plan ?? ""}`.trim(), gemaakt: tijdstip(x.created_at ?? x.create_time), labels: labelsVan(x.labels), ruw: x })));
}
