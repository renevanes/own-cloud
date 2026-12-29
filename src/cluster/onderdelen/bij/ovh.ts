/** OVHcloud Public Cloud: eu.api.ovh.com/console, /cloud/project (nagekeken 28-12-2026). Geen labels; de cloud herkent zijn servers aan de naam. */
import { bekend, lijst, teksten, tijdstip, type Band, type Haal, type Lees, type RuwOnderdeel, type Stand } from "../soorten.js";

const STAND: Record<string, Stand> = { ACTIVE: "aan", SHUTOFF: "uit", STOPPED: "uit", SUSPENDED: "uit", SHELVED: "uit", SHELVED_OFFLOADED: "uit", ERROR: "fout" };
const VRIJ: Record<string, Stand> = { "in-use": "vast", available: "los", error: "fout" };

export function leesOvh(haal: Haal, lees: Lees, project: string) {
  const p = `/cloud/project/${encodeURIComponent(project)}`, basis = (x: any) => ({ nummer: String(x.id), naam: x.name || String(x.id), regio: x.region ?? null, gemaakt: tijdstip(x.created ?? x.creationDate), ruw: x });
  void lees("server", async () => {
    const vormen = new Map(lijst(await haal(`${p}/flavor`).catch(() => [])).map((v) => [v.id, v]));
    return lijst(await haal(`${p}/instance`)).map((s): RuwOnderdeel => {
      const v = vormen.get(s.flavorId) ?? {}, ip = lijst(s.ipAddresses);
      return { ...basis(s), soort: "server", stand: STAND[s.status] ?? "bezig", type: v.name, cpus: v.vcpus, ramGb: v.ram ? Math.round(v.ram > 1000 ? v.ram / 1000 : v.ram) : null, gb: v.disk || null, aan: s.sshKeyId ? [{ soort: "sleutel", nummer: s.sshKeyId } as Band] : [],
        feiten: bekend({ ipv4: ip.filter((a) => a.type === "public" && a.version === 4).map((a) => a.ip), ipv6: ip.filter((a) => a.type === "public" && a.version === 6).map((a) => a.ip), prive: ip.filter((a) => a.type === "private").map((a) => a.ip), "stand-daar": s.status }) };
    });
  });
  void lees("schijf", async () => lijst(await haal(`${p}/volume`)).map((v): RuwOnderdeel => ({ ...basis(v), soort: "schijf", stand: VRIJ[v.status] ?? "bezig", type: v.type, gb: v.size, aan: lijst(v.attachedTo).map((s) => ({ soort: "server", nummer: s })),
    feiten: bekend({ start: v.bootable, omschrijving: v.description, "stand-daar": v.status }) })));
  void lees("kopie", async () => lijst(await haal(`${p}/volume/snapshot`)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "available" ? "goed" : "bezig", gb: k.size, aan: k.volumeId ? [{ soort: "schijf", nummer: k.volumeId }] : [], feiten: bekend({ omschrijving: k.description, "stand-daar": k.status }) })));
  void lees("kopie", async () => lijst(await haal(`${p}/snapshot`)).map((k): RuwOnderdeel => ({ ...basis(k), soort: "kopie", stand: k.status === "active" ? "goed" : "bezig", type: "Instance", gb: k.size ? Math.round(k.size * 10) / 10 : null, feiten: bekend({ "stand-daar": k.status }) })));
  void lees("netwerk", async () => lijst(await haal(`${p}/network/private`)).map((n): RuwOnderdeel => ({ ...basis(n), regio: lijst(n.regions).map((r) => r.region).join(", ") || null, soort: "netwerk", stand: "goed", feiten: bekend({ "stand-daar": n.status }) })));
  void lees("sleutel", async () => lijst(await haal(`${p}/sshkey`)).map((k): RuwOnderdeel => ({ ...basis(k), regio: null, soort: "sleutel", stand: "goed", type: "SSH", feiten: bekend({ vingerafdruk: k.fingerPrint }) })));
}

export function leesOvhDns(haal: Haal, lees: Lees, zone: string) {
  void lees("dns", async () => {
    // De lijst met alle zones mag de sleutel vaak niet zien, de eigen zone wel.
    const namen = teksten(await haal("/domain/zone").catch(() => (zone ? [zone] : [])));
    return Promise.all(namen.map(async (naam): Promise<RuwOnderdeel> => {
      const z = await haal(`/domain/zone/${encodeURIComponent(naam)}`);
      return { soort: "dns", nummer: naam, naam, stand: "goed", ruw: z, feiten: bekend({ naamservers: teksten(z.nameServers), beveiligd: undefined }) };
    }));
  });
}
