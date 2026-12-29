/** Exoscale: openapi-v2.exoscale.com (nagekeken 28-12-2026). Namen met streepjes, en alles per zone. De lijst met servers is kort; de rest staat bij de server zelf. */
import { bekend, labelsVan, lijst, poorten, regel, teksten, tijdstip, type Band, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const STAND: Record<string, Stand> = { running: "aan", stopped: "uit", error: "fout", destroyed: "fout" };
const VRIJ: Record<string, Stand> = { attached: "vast", detached: "los", error: "fout" };

export function leesExoscale(haal: (zone: string, pad: string) => Promise<any>, lees: Lees, zones: readonly string[]) {
  for (const zone of zones) {
    const basis = (x: any) => ({ nummer: `${zone}/${x.id}`, naam: x.name || x.id, regio: zone, labels: labelsVan(x.labels), gemaakt: tijdstip(x["created-at"]), ruw: x });
    const aan = (soort: Band["soort"], l: unknown): Band[] => lijst(l).map((x) => ({ soort, nummer: `${zone}/${x.id}` }));
    void lees("server", async () => {
      const vormen = new Map(lijst((await haal(zone, "/instance-type"))["instance-types"]).map((t) => [t.id, t]));
      return Promise.all(lijst((await haal(zone, "/instance")).instances).map(async (k): Promise<RuwOnderdeel> => {
        const s = await haal(zone, `/instance/${k.id}`), v = vormen.get(s["instance-type"]?.id);
        return { ...basis(s), soort: "server", stand: STAND[s.state] ?? "bezig", type: v ? `${v.family}.${v.size}` : null, cpus: v?.cpus, ramGb: v?.memory ? Math.round(v.memory / 1024 ** 3) : null, gb: s["disk-size"],
          aan: [...lijst(s["security-groups"]).map((g): Band => ({ soort: "firewall", nummer: g.id })), ...aan("adres", s["elastic-ips"]), ...aan("netwerk", s["private-networks"])],
          feiten: bekend({ ipv4: teksten(s["public-ip"]), ipv6: teksten(s["ipv6-address"]), besturing: s.template?.name, versleuteld: s["disk-encrypted"], "stand-daar": s.state }) };
      }));
    }, zone);
    void lees("schijf", async () => lijst((await haal(zone, "/block-storage"))["block-storage-volumes"]).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: VRIJ[v.state] ?? "bezig", type: "Block Storage", gb: v.size, aan: v.instance ? aan("server", [v.instance]) : [], feiten: bekend({ "stand-daar": v.state }) })), zone);
    for (const [pad, naam, bron] of [["/snapshot", "snapshots", "instance"], ["/block-storage-snapshot", "block-storage-snapshots", "block-storage-volume"]] as const)
      void lees("kopie", async () => lijst((await haal(zone, pad))[naam]).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.state === "error" ? "fout" : "goed", type: bron === "instance" ? "Instance" : "Block Storage", gb: k.size, aan: k[bron] ? aan(bron === "instance" ? "server" : "schijf", [k[bron]]) : [], feiten: bekend({ "stand-daar": k.state }) })), zone);
    void lees("adres", async () => {
      const servers = lijst((await haal(zone, "/instance")).instances);
      return lijst((await haal(zone, "/elastic-ip"))["elastic-ips"]).map((a): RuwOnderdeel => {
        const wie = servers.filter((s) => lijst(s["elastic-ips"]).some((x) => x.id === a.id));
        return { ...basis(a), naam: a.ip, soort: "adres", stand: wie.length ? "vast" : "los", type: "Elastic IP", aan: aan("server", wie), feiten: bekend({ [a.addressfamily === "inet6" ? "ipv6" : "ipv4"]: [a.ip], omschrijving: a.description }) };
      });
    }, zone);
    void lees("netwerk", async () => lijst((await haal(zone, "/private-network"))["private-networks"]).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", feiten: bekend({ bereik: teksten(n["start-ip"] && `${n["start-ip"]} - ${n["end-ip"]}`), omschrijving: n.description }) })), zone);
  }
  // Deze staan los van een zone: elke zone geeft dezelfde lijst, dus zonder zone in het nummer.
  const eerste = zones[0]; if (!eerste) return;
  void lees("firewall", async () => lijst((await haal(eerste, "/security-group"))["security-groups"]).map((g): RuwOnderdeel => ({ soort: "firewall", nummer: g.id, naam: g.name, stand: "goed", type: "Security group", ruw: g,
    feiten: bekend({ omschrijving: g.description, regels: lijst(g.rules).map((r) => regel(r["flow-direction"] === "ingress" ? "in" : "uit", true, r.protocol, poorten(r["start-port"], r["end-port"]))) }) })));
  void lees("sleutel", async () => lijst((await haal(eerste, "/ssh-key"))["ssh-keys"]).map((k): RuwOnderdeel => ({ soort: "sleutel", nummer: k.name, naam: k.name, stand: "goed", type: "SSH", ruw: k, feiten: bekend({ vingerafdruk: k.fingerprint }) })));
}

export function leesExoscaleDns(haal: (pad: string) => Promise<any>, lees: Lees) {
  void lees("dns", async () => Promise.all(lijst((await haal("/dns-domain"))["dns-domains"]).map(async (z): Promise<RuwOnderdeel> => {
    const r = lijst((await haal(`/dns-domain/${z.id}/record`))["dns-domain-records"]);
    return { soort: "dns", nummer: z.id, naam: z["unicode-name"], stand: "goed", gemaakt: tijdstip(z["created-at"]), ruw: { ...z, records: r }, feiten: bekend({ records: r.map((x) => `${x.name || "@"} ${x.type} ${x.content}`.slice(0, 300)) }) };
  })));
}
