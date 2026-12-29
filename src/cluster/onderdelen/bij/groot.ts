/** AWS (EC2, 2016-11-15), Microsoft Azure (Resource Manager) en Google Cloud (Compute Engine v1). Nagekeken 28-12-2026 op docs.aws.amazon.com, learn.microsoft.com/rest/api en cloud.google.com/compute/docs/reference. */
import { bekend, labelsVan, lijst, poorten, regel, teksten, tijdstip, type Band, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const waar = (x: unknown) => (x === "true" || x === true ? true : x === "false" || x === false ? false : undefined);

const AWS: Record<string, Stand> = { running: "aan", stopped: "uit", pending: "bezig", stopping: "bezig", "shutting-down": "bezig" };
/** `alles`: elke bladzijde van een lijst. De antwoorden zijn XML: elk getal is er tekst. */
export function leesAws(alles: (regio: string, actie: string, lijst: string, params?: Record<string, string>) => Promise<any[]>, lees: Lees, regios: readonly string[]) {
  for (const regio of regios) {
    const nr = (id: unknown) => `${regio}/${id}`, basis = (x: any, id: string) => { const labels = labelsVan(x.tagSet); return { nummer: nr(id), naam: labels.Name || x.groupName || id, regio, labels, ruw: x }; };
    void lees("server", async () => {
      const l = (await alles(regio, "DescribeInstances", "reservationSet")).flatMap((r) => lijst(r.instancesSet)).filter((s) => s.instanceState?.name !== "terminated");
      const vormen = new Map(l.length ? (await alles(regio, "DescribeInstanceTypes", "instanceTypeSet", Object.fromEntries([...new Set(l.map((s) => s.instanceType))].slice(0, 100).map((t, i) => [`InstanceType.${i + 1}`, String(t)]))).catch(() => [])).map((t) => [t.instanceType, t]) : []);
      return l.map((s): RuwOnderdeel => {
        const v = vormen.get(s.instanceType);
        return { ...basis(s, s.instanceId), soort: "server", stand: AWS[s.instanceState?.name] ?? "fout", type: s.instanceType, cpus: Number(v?.vCpuInfo?.defaultVCpus) || Number(s.cpuOptions?.coreCount) * Number(s.cpuOptions?.threadsPerCore) || null, ramGb: v?.memoryInfo?.sizeInMiB ? Number(v.memoryInfo.sizeInMiB) / 1024 : null, gemaakt: tijdstip(s.launchTime),
          aan: [...lijst(s.blockDeviceMapping).map((d): Band => ({ soort: "schijf", nummer: nr(d.ebs?.volumeId) })), ...lijst(s.groupSet).map((g): Band => ({ soort: "firewall", nummer: nr(g.groupId) })), ...(s.vpcId ? [{ soort: "netwerk" as const, nummer: nr(s.vpcId) }] : []), ...(s.keyName ? [{ soort: "sleutel" as const, nummer: nr(s.keyName) }] : [])],
          feiten: bekend({ ipv4: teksten(s.ipAddress), prive: teksten(s.privateIpAddress), datacenter: s.placement?.availabilityZone, besturing: s.platformDetails, omgekeerd: teksten(s.dnsName), "stand-daar": s.instanceState?.name }) };
      });
    }, regio);
    void lees("schijf", async () => (await alles(regio, "DescribeVolumes", "volumeSet")).map((v): RuwOnderdeel => ({ ...basis(v, v.volumeId), soort: "schijf", stand: lijst(v.attachmentSet).length ? "vast" : v.status === "available" ? "los" : "bezig", type: v.volumeType, gb: Number(v.size) || null, gemaakt: tijdstip(v.createTime),
      aan: lijst(v.attachmentSet).map((a) => ({ soort: "server", nummer: nr(a.instanceId) })), feiten: bekend({ versleuteld: waar(v.encrypted), snelheid: v.iops ? `${v.iops} IOPS` : null, datacenter: v.availabilityZone, "wis-mee": waar(lijst(v.attachmentSet)[0]?.deleteOnTermination), "stand-daar": v.status }) })), regio);
    void lees("kopie", async () => (await alles(regio, "DescribeSnapshots", "snapshotSet", { "Owner.1": "self" })).map((k): RuwOnderdeel => ({ ...basis(k, k.snapshotId), soort: "kopie", stand: k.status === "completed" ? "goed" : k.status === "error" ? "fout" : "bezig", gb: Number(k.volumeSize) || null, gemaakt: tijdstip(k.startTime),
      aan: k.volumeId ? [{ soort: "schijf", nummer: nr(k.volumeId) }] : [], feiten: bekend({ versleuteld: waar(k.encrypted), omschrijving: k.description }) })), regio);
    void lees("adres", async () => (await alles(regio, "DescribeAddresses", "addressesSet")).map((a): RuwOnderdeel => ({ ...basis(a, a.allocationId ?? a.publicIp), naam: a.publicIp, soort: "adres", stand: a.associationId || a.instanceId ? "vast" : "los", type: "Elastic IP", aan: a.instanceId ? [{ soort: "server", nummer: nr(a.instanceId) }] : [], feiten: { ipv4: [a.publicIp] } })), regio);
    void lees("firewall", async () => (await alles(regio, "DescribeSecurityGroups", "securityGroupInfo")).map((g): RuwOnderdeel => ({ ...basis(g, g.groupId), soort: "firewall", stand: "goed", type: "Security group", aan: g.vpcId ? [{ soort: "netwerk", nummer: nr(g.vpcId) }] : [],
      feiten: bekend({ omschrijving: g.groupDescription, regels: [["in", g.ipPermissions] as const, ["uit", g.ipPermissionsEgress] as const].flatMap(([r, l]) => lijst(l).map((p) => regel(r, true, p.ipProtocol === "-1" ? "" : p.ipProtocol, p.fromPort === "-1" ? "" : poorten(p.fromPort, p.toPort)))) }) })), regio);
    void lees("netwerk", async () => (await alles(regio, "DescribeVpcs", "vpcSet")).map((n): RuwOnderdeel => ({ ...basis(n, n.vpcId), soort: "netwerk", stand: "goed", type: "VPC", feiten: bekend({ bereik: teksten(n.cidrBlock), "stand-daar": n.state }) })), regio);
    void lees("sleutel", async () => (await alles(regio, "DescribeKeyPairs", "keySet")).map((k): RuwOnderdeel => ({ ...basis(k, k.keyName), naam: k.keyName, soort: "sleutel", stand: "goed", type: "SSH", gemaakt: tijdstip(k.createTime), feiten: bekend({ vingerafdruk: k.keyFingerprint }) })), regio);
  }
}

/** `alles`: elke bladzijde van een lijst onder het abonnement. Een server van je cloud heeft een eigen groep; die naam is zijn nummer. */
export function leesAzure(alles: (pad: string) => Promise<any[]>, lees: Lees) {
  const groep = (id: unknown) => /\/resourceGroups\/([^/]+)/i.exec(String(id ?? ""))?.[1] ?? "", kort = (id: unknown) => { const s = String(id ?? ""), g = groep(s); return `${g}/${s.split("/").at(-1)}`.toLowerCase(); };
  const server = (id: unknown) => (/^eigen-cloud-/i.test(groep(id)) ? groep(id).toLowerCase() : kort(id));
  const basis = (x: any) => ({ nummer: kort(x.id), naam: /^eigen$/.test(x.name) ? groep(x.id) : x.name, regio: x.location ?? null, labels: labelsVan(x.tags), gemaakt: tijdstip(x.properties?.timeCreated), ruw: x });
  const C = "/providers/Microsoft.Compute", N = "/providers/Microsoft.Network", CV = "api-version=2024-07-01", NV = "api-version=2024-05-01", DV = "api-version=2024-03-02";
  void lees("server", async () => {
    const stand = new Map((await alles(`${C}/virtualMachines?${CV}&statusOnly=true`).catch(() => [])).map((s) => [kort(s.id), lijst(s.properties?.instanceView?.statuses).map((x) => String(x.code)).find((c) => c.startsWith("PowerState/"))?.slice(11)]));
    return (await alles(`${C}/virtualMachines?${CV}`)).map((s): RuwOnderdeel => {
      const p = s.properties ?? {}, nu = stand.get(kort(s.id)), os = p.storageProfile?.osDisk, beeld = p.storageProfile?.imageReference;
      return { ...basis(s), nummer: server(s.id), soort: "server", stand: nu === "running" ? "aan" : nu ? (/stopped|deallocated/.test(nu) ? "uit" : "bezig") : undefined, type: p.hardwareProfile?.vmSize, gb: os?.diskSizeGB,
        aan: [os?.managedDisk?.id, ...lijst(p.storageProfile?.dataDisks).map((d) => d.managedDisk?.id)].filter(Boolean).map((id) => ({ soort: "schijf", nummer: kort(id) })),
        feiten: bekend({ besturing: teksten(beeld?.offer, beeld?.sku).join(" "), datacenter: teksten(s.zones).join(", "), "stand-daar": nu }) };
    });
  });
  void lees("schijf", async () => (await alles(`${C}/disks?${DV}`)).map((d): RuwOnderdeel => ({ ...basis(d), soort: "schijf", stand: d.managedBy ? "vast" : "los", type: d.sku?.name, gb: d.properties?.diskSizeGB, aan: d.managedBy ? [{ soort: "server", nummer: server(d.managedBy) }] : [], feiten: bekend({ versleuteld: d.properties?.encryption ? true : undefined, start: d.properties?.osType ? true : undefined, "stand-daar": d.properties?.diskState }) })));
  void lees("kopie", async () => (await alles(`${C}/snapshots?${DV}`)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: "goed", type: k.sku?.name, gb: k.properties?.diskSizeGB, aan: k.properties?.creationData?.sourceResourceId ? [{ soort: "schijf", nummer: kort(k.properties.creationData.sourceResourceId) }] : [] })));
  void lees("adres", async () => {
    const kaarten = new Map((await alles(`${N}/networkInterfaces?${NV}`).catch(() => [])).map((n) => [String(n.id).toLowerCase(), n.properties?.virtualMachine?.id]));
    return (await alles(`${N}/publicIPAddresses?${NV}`)).map((a): RuwOnderdeel => {
      const p = a.properties ?? {}, wie = kaarten.get(String(p.ipConfiguration?.id ?? "").toLowerCase().replace(/\/ipconfigurations\/.*$/, ""));
      return { ...basis(a), naam: p.ipAddress ?? a.name, soort: "adres", stand: p.ipConfiguration ? "vast" : "los", type: a.sku?.name, aan: wie ? [{ soort: "server", nummer: server(wie) }] : [], feiten: bekend({ [p.publicIPAddressVersion === "IPv6" ? "ipv6" : "ipv4"]: teksten(p.ipAddress), omgekeerd: teksten(p.dnsSettings?.fqdn), "vast-adres": p.publicIPAllocationMethod === "Static" }) };
    });
  });
  void lees("firewall", async () => (await alles(`${N}/networkSecurityGroups?${NV}`)).map((g): RuwOnderdeel => ({ ...basis(g), soort: "firewall", stand: "goed", type: "Security group",
    aan: /^eigen-cloud-/i.test(groep(g.id)) ? [{ soort: "server", nummer: server(g.id) }] : [],
    feiten: bekend({ regels: lijst(g.properties?.securityRules).map(({ properties: r }) => regel(r.direction === "Inbound" ? "in" : "uit", r.access === "Allow", r.protocol === "*" ? "" : r.protocol, lijst(r.destinationPortRanges).join(", ") || (r.destinationPortRange === "*" ? "" : r.destinationPortRange))) }) })));
  void lees("netwerk", async () => (await alles(`${N}/virtualNetworks?${NV}`)).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", aan: /^eigen-cloud-/i.test(groep(n.id)) ? [{ soort: "server", nummer: server(n.id) }] : [], feiten: bekend({ bereik: teksten(n.properties?.addressSpace?.addressPrefixes) }) })));
}

const GCE: Record<string, Stand> = { RUNNING: "aan", TERMINATED: "uit", STOPPED: "uit", SUSPENDED: "uit" };
/** `samen`: een lijst over alle zones heen; `overal`: een lijst van het hele project. */
export function leesGoogle(samen: (wat: string) => Promise<any[]>, overal: (wat: string) => Promise<any[]>, lees: Lees) {
  const naam = (url: unknown) => String(url ?? "").split("/").at(-1) ?? "", plek = (x: any) => naam(x.zone ?? x.region) || null, nr = (x: any) => (plek(x) ? `${plek(x)}/${x.name}` : String(x.name));
  const vanUrl = (url: unknown) => { const m = /\/(?:zones|regions)\/([^/]+)\/[^/]+\/([^/]+)$/.exec(String(url ?? "")); return m ? `${m[1]}/${m[2]}` : naam(url); };
  const basis = (x: any) => ({ nummer: nr(x), naam: x.name, regio: plek(x), labels: labelsVan(x.labels), gemaakt: tijdstip(x.creationTimestamp), ruw: x });
  void lees("server", async () => (await samen("instances")).map((s): RuwOnderdeel => {
    const nic = lijst(s.networkInterfaces), schijven = lijst(s.disks);
    return { ...basis(s), soort: "server", stand: GCE[s.status] ?? "bezig", type: naam(s.machineType), gb: Number(schijven[0]?.diskSizeGb) || null, aan: [...schijven.map((d): Band => ({ soort: "schijf", nummer: vanUrl(d.source) })), ...nic.map((n): Band => ({ soort: "netwerk", nummer: naam(n.network) }))],
      feiten: bekend({ ipv4: teksten(nic.map((n) => lijst(n.accessConfigs).map((a) => a.natIP))), ipv6: teksten(nic.map((n) => lijst(n.ipv6AccessConfigs).map((a) => a.externalIpv6))), prive: teksten(nic.map((n) => n.networkIP)), beveiligd: s.deletionProtection, "stand-daar": s.status }) };
  }));
  void lees("schijf", async () => (await samen("disks")).map((d): RuwOnderdeel => ({ ...basis(d), soort: "schijf", stand: lijst(d.users).length ? "vast" : d.status === "READY" ? "los" : "bezig", type: naam(d.type), gb: Number(d.sizeGb) || null, aan: lijst(d.users).map((u) => ({ soort: "server", nummer: vanUrl(u) })), feiten: bekend({ versleuteld: true, bron: naam(d.sourceImage), "stand-daar": d.status }) })));
  void lees("kopie", async () => (await overal("snapshots")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "READY" ? "goed" : k.status === "FAILED" ? "fout" : "bezig", gb: Number(k.diskSizeGb) || null, aan: k.sourceDisk ? [{ soort: "schijf", nummer: vanUrl(k.sourceDisk) }] : [] })));
  void lees("adres", async () => (await samen("addresses")).map((a): RuwOnderdeel => ({ ...basis(a), naam: a.address, soort: "adres", stand: a.status === "IN_USE" ? "vast" : "los", type: a.addressType, aan: lijst(a.users).filter((u) => /\/instances\//.test(u)).map((u) => ({ soort: "server", nummer: vanUrl(u) })), feiten: bekend({ [a.ipVersion === "IPV6" ? "ipv6" : "ipv4"]: [a.address], omschrijving: a.name }) })));
  void lees("firewall", async () => (await overal("firewalls")).map((f): RuwOnderdeel => ({ ...basis(f), soort: "firewall", stand: f.disabled ? "uit" : "goed", aan: [{ soort: "netwerk", nummer: naam(f.network) }],
    feiten: bekend({ omschrijving: f.description, regels: [...lijst(f.allowed).map((r) => [true, r] as const), ...lijst(f.denied).map((r) => [false, r] as const)].map(([mag, r]) => regel(f.direction === "EGRESS" ? "uit" : "in", mag, r.IPProtocol, lijst(r.ports).join(", "))) }) })));
  void lees("netwerk", async () => (await overal("networks")).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", type: "VPC", feiten: bekend({ bereik: teksten(n.IPv4Range), omschrijving: n.description }) })));
}
