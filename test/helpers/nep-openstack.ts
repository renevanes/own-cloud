/**
 * Een nagebootste aanbieder met OpenStack: inloggen, servers, netwerk en systeembestanden, in het geheugen. Hij controleert zelf het token en of
 * alles bestaat waar een verzoek naar verwijst. Te gebruiken via `fetch` (alsFetch) of als echte server op 127.0.0.1 (alsServer).
 */
import http from "node:http";

export interface Vraag { method: string; url: URL; headers: Record<string, string>; json: any }
interface Antwoord { status: number; json?: unknown; kop?: Record<string, string> }
interface Regio { naam: string; servers: any[]; netten: any[]; subnetten: any[]; routers: any[]; poorten: any[]; adressen: any[]; groepen: any[]; zones: string[] }

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nee = (status: number, message: string, soort = "badRequest"): Antwoord => ({ status, json: { [soort]: { message, code: status } } });

export function nepOpenstack(o: { regios: string[]; zones?: string[]; netten: { name: string; extern?: boolean; gedeeld?: boolean; v6?: boolean }[]; rechtstreeks?: boolean; mag: (inlog: any) => boolean; vormen?: any[]; beelden?: any[]; rol?: string }) {
  let teller = 1, tokens = 0;
  const nr = () => uuid(teller++), vragen: Vraag[] = [], basis = { url: "https://nep.test" }, goed = new Set<string>();
  const vormen = o.vormen ?? [{ id: "f1", name: "Standard 4GB", ram: 4096, vcpus: 2, disk: 100 }, { id: "f2", name: "Los.large", ram: 8192, vcpus: 2, disk: 0 }, { id: "f3", name: "gpu.large", ram: 8192, vcpus: 2, disk: 50 }];
  const beelden = o.beelden ?? [
    { id: "b-oud", name: "Ubuntu 24.04", status: "active", visibility: "public", created_at: "2026-01-01T00:00:00Z", min_disk: 5 }, { id: "b-nieuw", name: "ubuntu-24.04-x86_64", status: "active", visibility: "public", created_at: "2026-11-01T00:00:00Z", min_disk: 5 },
    { id: "b-arm", name: "Ubuntu 24.04 arm64", status: "active", visibility: "public", created_at: "2026-12-01T00:00:00Z" }, { id: "b-vreemd", name: "Ubuntu 24.04", status: "active", visibility: "community", owner: "iemand", created_at: "2026-12-20T00:00:00Z" },
    { id: "b-22", name: "Ubuntu 22.04", status: "active", visibility: "public", created_at: "2026-12-01T00:00:00Z" },
  ];
  const regios = new Map<string, Regio>(o.regios.map((naam) => [naam, { naam, servers: [], subnetten: [], routers: [], poorten: [], adressen: [], groepen: [], zones: o.zones ?? ["nova"],
    netten: o.netten.map((n) => ({ id: nr(), name: n.name, status: "ACTIVE", "router:external": !!n.extern, shared: !!n.gedeeld, v6: n.v6 })) }]));
  const stand = { kapot: new Set<string>(), rondes: 1, fout: "", verlopen: false, sleutels: [] as { access: string; secret: string; tenant_id: string; user_id: string }[] };

  function antwoord(v: Vraag): Antwoord {
    vragen.push(v);
    const pad = v.url.pathname, j = v.json;
    if (pad === "/v3/auth/tokens" && v.method === "POST") {
      if (!o.mag(j.auth)) return nee(401, "The request you have made requires authentication.", "error");
      const token = `token-${++tokens}`; goed.add(token);
      const ep = (type: string, staart: string) => ({ type, endpoints: o.regios.flatMap((r) => [{ interface: "admin", region_id: r, url: "https://intern.test" }, { interface: "public", region_id: r, region: r, url: `${basis.url}/${r}/${type}${staart}` }]) });
      return { status: 201, kop: { "x-subject-token": token }, json: { token: { expires_at: new Date(Date.now() + 3600_000).toISOString(), project: { id: "proj" }, user: { id: "gebr" }, roles: [{ name: o.rol ?? "member" }], catalog: [ep("compute", "/v2.1"), ep("network", ""), ep("image", "/v2")] } } };
    }
    if (stand.verlopen) { goed.clear(); stand.verlopen = false; }
    if (!goed.has(v.headers["x-auth-token"])) return nee(401, "verlopen", "error");
    if (pad === "/v3/users/gebr/credentials/OS-EC2") {
      if (v.method === "GET") return { status: 200, json: { credentials: stand.sleutels } };
      if (stand.fout === "sleutel") return nee(403, "You are not authorized to perform the requested action.", "error");
      stand.sleutels.push({ access: `toegang-${nr()}`, secret: "geheim", tenant_id: j.tenant_id, user_id: "gebr" });
      return { status: 201, json: { credential: stand.sleutels.at(-1) } };
    }
    const [, naam, onderdeel, , ...rest] = pad.split("/"), r = regios.get(naam);
    if (!r) return nee(404, "regio");
    if (stand.kapot.has(naam)) return nee(500, "storing");
    const q = v.url.searchParams, wat = rest.join("/");
    if (onderdeel === "image") return { status: 200, json: { images: beelden } };
    if (onderdeel === "compute") {
      if (wat === "flavors/detail") return { status: 200, json: { flavors: q.get("marker") ? vormen.slice(1) : vormen.slice(0, 1), flavors_links: q.get("marker") ? [] : [{ rel: "next", href: "x" }] } };
      if (wat === "os-availability-zone") return { status: 200, json: { availabilityZoneInfo: r.zones.map((z) => ({ zoneName: z, zoneState: { available: true } })) } };
      if (wat === "servers" && v.method === "GET") return { status: 200, json: { servers: r.servers } };
      if (wat === "servers/detail") return { status: 200, json: { servers: r.servers } };
      if (wat === "servers" && v.method === "POST") {
        const s = j.server, netten = s.networks.map((n: { uuid: string }) => r.netten.find((x) => x.id === n.uuid));
        if (netten.some((n: unknown) => !n)) return nee(400, "Network not found");
        if (!o.rechtstreeks && netten.some((n: any) => n["router:external"])) return nee(403, "It is not allowed to create an interface on external network x", "forbidden");
        if (!vormen.some((x) => x.id === s.flavorRef)) return nee(400, "flavor");
        const beeld = s.imageRef ?? s.block_device_mapping_v2?.[0]?.uuid; if (!beelden.some((x) => x.id === beeld)) return nee(400, "image");
        if (!s.security_groups.every((g: { name: string }) => r.groepen.some((x) => x.name === g.name))) return nee(400, "Security group not found");
        if (stand.fout.startsWith("maak:")) return nee(403, stand.fout.slice(5), "forbidden");
        const id = nr(); let n = 1;
        const addresses = Object.fromEntries(netten.map((x: any) => [x.name, [{ version: x.v6 ? 6 : 4, addr: x["router:external"] ? (x.v6 ? "2001:db8::7" : "203.0.113.7") : `10.77.0.${++n}` }]]));
        r.servers.push({ id, name: s.name, status: "BUILD", metadata: s.metadata, addresses, gevraagd: s, rondes: stand.rondes }); r.poorten.push({ id: nr(), device_id: id, network_id: netten[0].id });
        return { status: 202, json: { server: { id } } };
      }
      const s = r.servers.find((x) => x.id === rest[1]);
      if (!s) return nee(404, "Instance not found", "itemNotFound");
      if (v.method === "DELETE") { r.servers = r.servers.filter((x) => x !== s); r.poorten = r.poorten.filter((p) => p.device_id !== s.id); return { status: 204 }; }
      if (rest[2] === "action") { s.actie = j; return { status: 202 }; }
      if (s.status === "BUILD" && --s.rondes <= 0) { s.status = stand.fout === "start" ? "ERROR" : "ACTIVE"; if (stand.fout === "start") s.fault = { message: "No valid host was found." }; }
      return { status: 200, json: { server: s } };
    }
    // Netwerk
    const soorten: Record<string, [keyof Regio, string]> = { networks: ["netten", "network"], subnets: ["subnetten", "subnet"], routers: ["routers", "router"], ports: ["poorten", "port"], floatingips: ["adressen", "floatingip"], "security-groups": ["groepen", "security_group"] };
    if (rest[0] === "security-group-rules") { const x = j.security_group_rule; r.groepen.find((g) => g.id === x.security_group_id)!.security_group_rules.push(x); return { status: 201, json: {} }; }
    const [lijst, een] = soorten[rest[0]] ?? []; if (!lijst) return nee(404, wat);
    const l = r[lijst] as any[], ding = l.find((x) => x.id === rest[1]);
    if (v.method === "GET") return { status: 200, json: { [rest[0].replaceAll("-", "_")]: l.filter((x) => [...q].every(([k, w]) => x[k] === w)) } };
    if (v.method === "POST") {
      const nieuw = { id: nr(), ...j[een] };
      if (een === "security_group") nieuw.security_group_rules = [{ direction: "egress", ethertype: "IPv4", protocol: null, port_range_min: null }];
      if (een === "floatingip") { if (!r.poorten.some((p) => p.id === nieuw.port_id)) return nee(404, "Port not found", "NeutronError"); if (stand.fout === "adres") return { status: 409, json: { NeutronError: { message: "Quota exceeded for resources: ['floatingip'].", type: "OverQuota" } } }; nieuw.floating_ip_address = "203.0.113.9"; }
      l.push(nieuw); return { status: 201, json: { [een]: nieuw } };
    }
    if (!ding) return nee(404, "weg", "NeutronError");
    if (v.method === "DELETE") { (r[lijst] as any[]) = l.filter((x) => x !== ding); return { status: 204 }; }
    if (rest[2] === "add_router_interface") { r.poorten.push({ id: nr(), device_id: ding.id, network_id: r.subnetten.find((x) => x.id === j.subnet_id).network_id }); return { status: 200, json: {} }; }
    Object.assign(ding, j[een]); return { status: 200, json: { [een]: ding } };
  }

  const alsFetch = (async (u: string | URL, init: RequestInit = {}) => {
    const a = antwoord({ method: init.method ?? "GET", url: new URL(String(u)), headers: init.headers as Record<string, string>, json: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(a.status === 204 ? null : JSON.stringify(a.json ?? {}), { status: a.status, headers: a.kop });
  }) as typeof fetch;
  async function alsServer() {
    const srv = http.createServer(async (req, res) => {
      let t = ""; for await (const c of req) t += c;
      const a = antwoord({ method: req.method!, url: new URL(req.url!, basis.url), headers: req.headers as Record<string, string>, json: t ? JSON.parse(t) : null });
      res.writeHead(a.status, { "content-type": "application/json", ...a.kop }); res.end(a.status === 204 ? undefined : JSON.stringify(a.json ?? {}));
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    basis.url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    return { url: basis.url, dicht: () => new Promise<void>((ok) => { srv.close(() => ok()); srv.closeAllConnections(); }) };
  }
  return { regios, vragen, stand, alsFetch, alsServer };
}
