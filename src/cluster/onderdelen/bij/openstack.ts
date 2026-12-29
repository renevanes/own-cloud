/**
 * OpenStack: docs.openstack.org/api-ref (compute, network v2.0 en block-storage v3). Een aanbieder die een onderdeel niet heeft geeft 404; dan is het er
 * gewoon niet. Het nummer is "REGIO/uuid", net als in de adapter.
 */
import { bekend, labelsVan, lijst, poorten, regel, teksten, tijdstip, type Band, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

export type StackHaal = (dienst: "compute" | "network" | "volume", regio: string, pad: string) => Promise<any>;
const STAND: Record<string, Stand> = { ACTIVE: "aan", SHUTOFF: "uit", SUSPENDED: "uit", PAUSED: "uit", SHELVED_OFFLOADED: "uit", ERROR: "fout" };
const VRIJ: Record<string, Stand> = { "in-use": "vast", available: "los", error: "fout" };
const huis = (ip: string) => /^(10|127|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.|^f[cde]/i.test(ip);

export function leesOpenstack(haal: StackHaal, lees: Lees, regios: readonly string[]) {
  for (const regio of regios) {
    /** `<naam>_links` met rel "next" betekent dat er meer is; dan verder vanaf het laatste. */
    const alle = async (dienst: Parameters<StackHaal>[0], pad: string, naam: string) => {
      const uit: any[] = [];
      for (let na = ""; ;) {
        const j = await haal(dienst, regio, `${pad}${pad.includes("?") ? "&" : "?"}limit=200${na ? `&marker=${encodeURIComponent(na)}` : ""}`), l = lijst(j[naam]);
        uit.push(...l);
        const volgende = String(l.at(-1)?.id ?? "");
        if (!volgende || volgende === na || !lijst(j[`${naam}_links`]).some((x) => x.rel === "next")) return uit;
        na = volgende;
      }
    };
    const nr = (id: unknown) => `${regio}/${id}`, basis = (x: any) => ({ nummer: nr(x.id), naam: x.name || x.id, regio, gemaakt: tijdstip(x.created ?? x.created_at), ruw: x });
    void lees("server", async () => {
      const vormen = new Map((await alle("compute", "/flavors/detail", "flavors").catch(() => [])).map((v) => [String(v.id), v])), groepen = new Map((await alle("network", "/security-groups", "security_groups").catch(() => [])).map((g) => [g.name, g.id]));
      return (await alle("compute", "/servers/detail", "servers")).filter((s) => !/deleted/i.test(s.status ?? "")).map((s): RuwOnderdeel => {
        const v = vormen.get(String(s.flavor?.id)) ?? s.flavor ?? {}, adres = Object.values((s.addresses ?? {}) as Record<string, { addr: string; version: number }[]>).flat();
        return {
          ...basis(s), regio: s["OS-EXT-AZ:availability_zone"] ? `${regio}@${s["OS-EXT-AZ:availability_zone"]}` : regio, soort: "server", stand: STAND[s.status] ?? "bezig", type: v.name ?? v.original_name, cpus: v.vcpus, ramGb: v.ram ? Math.round(v.ram / 102.4) / 10 : null, gb: v.disk || null, labels: labelsVan(s.metadata),
          aan: [...lijst(s["os-extended-volumes:volumes_attached"]).map((x): Band => ({ soort: "schijf", nummer: nr(x.id) })), ...lijst(s.security_groups).flatMap((g): Band[] => (groepen.has(g.name) ? [{ soort: "firewall", nummer: nr(groepen.get(g.name)) }] : [])),
            ...(s.key_name ? [{ soort: "sleutel" as const, nummer: nr(s.key_name) }] : [])],
          feiten: bekend({ ipv4: adres.filter((a) => a.version === 4 && !huis(a.addr)).map((a) => a.addr), ipv6: adres.filter((a) => a.version === 6 && !huis(a.addr)).map((a) => a.addr), prive: adres.filter((a) => huis(a.addr)).map((a) => a.addr),
            datacenter: s["OS-EXT-AZ:availability_zone"], "stand-daar": s.status }),
        };
      });
    }, regio);
    void lees("schijf", async () => (await alle("volume", "/volumes/detail", "volumes")).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: VRIJ[v.status] ?? "bezig", type: v.volume_type, gb: v.size, labels: labelsVan(v.metadata),
      aan: lijst(v.attachments).map((a) => ({ soort: "server", nummer: nr(a.server_id) })), feiten: bekend({ versleuteld: v.encrypted, start: v.bootable === "true", omschrijving: v.description, "stand-daar": v.status }) })), regio);
    void lees("kopie", async () => (await alle("volume", "/snapshots/detail", "snapshots")).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "available" ? "goed" : k.status === "error" ? "fout" : "bezig", gb: k.size, labels: labelsVan(k.metadata),
      aan: k.volume_id ? [{ soort: "schijf", nummer: nr(k.volume_id) }] : [], feiten: bekend({ omschrijving: k.description, "stand-daar": k.status }) })), regio);
    void lees("adres", async () => {
      const poort = new Map((await alle("network", "/ports", "ports").catch(() => [])).map((p) => [p.id, p.device_id]));
      return (await alle("network", "/floatingips", "floatingips")).map((a): RuwOnderdeel => {
        const wie = a.port_id ? poort.get(a.port_id) : null;
        return { ...basis(a), naam: a.floating_ip_address, soort: "adres", stand: a.port_id ? "vast" : "los", type: "Floating IP", aan: wie ? [{ soort: "server", nummer: nr(wie) }] : [], feiten: bekend({ ipv4: [a.floating_ip_address], omschrijving: a.description, "stand-daar": a.status }) };
      });
    }, regio);
    void lees("netwerk", async () => {
      const deel = await alle("network", "/subnets", "subnets").catch(() => []);
      // Netwerken van de aanbieder zelf zijn van iedereen; alleen die van dit account tellen.
      return (await alle("network", "/networks", "networks")).filter((n) => !n["router:external"] && !n.shared).map((n): RuwOnderdeel => ({ ...basis(n), soort: "netwerk", stand: "goed", feiten: bekend({ bereik: teksten(deel.filter((d) => d.network_id === n.id).map((d) => d.cidr)), "stand-daar": n.status }) }));
    }, regio);
    void lees("firewall", async () => (await alle("network", "/security-groups", "security_groups")).map((g): RuwOnderdeel => ({ ...basis(g), soort: "firewall", stand: "goed", type: "Security group",
      feiten: bekend({ omschrijving: g.description, regels: lijst(g.security_group_rules).map((r) => regel(r.direction === "ingress" ? "in" : "uit", true, teksten(r.ethertype, r.protocol).join(" "), poorten(r.port_range_min, r.port_range_max))) }) })), regio);
    void lees("sleutel", async () => lijst((await haal("compute", regio, "/os-keypairs")).keypairs).map(({ keypair: k }): RuwOnderdeel => ({ soort: "sleutel", nummer: nr(k.name), naam: k.name, regio, stand: "goed", type: "SSH", ruw: k, feiten: bekend({ vingerafdruk: k.fingerprint }) })), regio);
  }
}
