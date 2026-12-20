/**
 * Nep-Hetzner Cloud (/hz/…) en nep-UpCloud (/upc/…) voor de serverproxy van de Dienst. Alleen wat de adapters en de
 * proxy gebruiken, met labels zoals de echte API's (Hetzner: object, UpCloud: {label: [{key, value}]}).
 */
import http from "node:http";

export type FakeCall = { method: string; path: string; auth: string; body: any };

export function fakeServers(token = "dienst-token") {
  const calls: FakeCall[] = [];
  let n = 100;
  const hz = new Map<string, any>();
  const upc = new Map<string, any>();
  const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const templates = [
    { uuid: "01000000-0000-4000-8000-000030240200", title: "Ubuntu Server 24.04 LTS (Noble Numbat)", access: "public", type: "template" },
    { uuid: "0aaaaaaa-0000-4000-8000-000000000001", title: "Ubuntu Server 24.04 kopie van de Dienst", access: "private", type: "template" },
  ];
  const upcLabels = (s: any) => Object.fromEntries((s.labels?.label ?? []).map((l: any) => [l.key, l.value]));

  const handle = (c: FakeCall, url: URL): [number, unknown] => {
    if (c.auth !== `Bearer ${token}`) return [401, { error: { code: "unauthorized", message: "invalid token" } }];
    const p = url.pathname;
    let m: RegExpExecArray | null;
    // ── Hetzner ──
    if (p === "/hz/server_types") return [200, { server_types: [
      { name: "cx23", cores: 2, memory: 4, architecture: "x86", deprecation: null, prices: [{ location: "fsn1", price_monthly: { gross: "4.0000" } }, { location: "hel1", price_monthly: { gross: "4.0000" } }] },
      { name: "cx33", cores: 4, memory: 8, architecture: "x86", deprecation: null, prices: [{ location: "fsn1", price_monthly: { gross: "7.0000" } }] },
    ] }];
    if (p === "/hz/servers" && c.method === "GET") {
      const sel = url.searchParams.get("label_selector");
      const want = sel ? Object.fromEntries(sel.split(",").map((x) => x.split("="))) : {};
      const list = [...hz.values()].filter((s) => Object.entries(want).every(([k, v]) => s.labels[k] === v));
      return [200, { servers: list, meta: { pagination: { page: 1, next_page: null } } }];
    }
    if (p === "/hz/servers" && c.method === "POST") {
      const id = String(++n);
      const s = { id: Number(id), name: c.body.name, status: "initializing", labels: c.body.labels ?? {}, created: new Date().toISOString(), datacenter: { location: { name: c.body.location } },
        server_type: { name: c.body.server_type, prices: [{ location: c.body.location, price_monthly: { gross: "4.0000" } }] }, image: c.body.image, user_data: c.body.user_data, ssh_keys: c.body.ssh_keys,
        public_net: { ipv4: { ip: `192.0.2.${n % 250}` }, ipv6: { ip: `2001:db8:${n}::/64` } } };
      hz.set(id, s);
      return [201, { server: s, root_password: null }];
    }
    if ((m = /^\/hz\/servers\/(\d+)$/.exec(p))) {
      const s = hz.get(m[1]);
      if (!s) return [404, { error: { code: "not_found", message: "server not found" } }];
      if (c.method === "DELETE") { hz.delete(m[1]); return [200, { action: { id: ++n, command: "delete_server" } }]; }
      return [200, { server: s }];
    }
    if ((m = /^\/hz\/servers\/(\d+)\/actions\/([a-z_]+)$/.exec(p)) && c.method === "POST") {
      const s = hz.get(m[1]);
      if (!s) return [404, { error: { code: "not_found", message: "server not found" } }];
      if (m[2] === "poweroff") s.status = "off";
      if (m[2] === "change_dns_ptr") s.ptr = c.body.dns_ptr;
      return [201, { action: { id: ++n, command: m[2] } }];
    }
    // ── UpCloud ──
    if (p === "/upc/account") return [200, { account: { username: "dienst-hoofdaccount", credits: 1000 } }];
    if (p === "/upc/plan") return [200, { plans: { plan: [{ name: "1xCPU-1GB", core_number: 1, memory_amount: 1024 }, { name: "2xCPU-4GB", core_number: 2, memory_amount: 4096 }] } }];
    if (p === "/upc/storage/template") return [200, { storages: { storage: templates } }];
    if ((m = /^\/upc\/storage\/([0-9a-f-]{36})$/.exec(p))) {
      const t = templates.find((x) => x.uuid === m![1]);
      return t ? [200, { storage: t }] : [404, { error: { error_code: "STORAGE_NOT_FOUND", error_message: "not found" } }];
    }
    if (p === "/upc/server" && c.method === "GET") {
      const want = Object.fromEntries(url.searchParams.getAll("label").map((x) => { const i = x.indexOf("="); return [x.slice(0, i), x.slice(i + 1)]; }));
      return [200, { servers: { server: [...upc.values()].filter((s) => Object.entries(want).every(([k, v]) => upcLabels(s)[k] === v)) } }];
    }
    if (p === "/upc/server" && c.method === "POST") {
      const s = { ...c.body.server, uuid: uuid(), state: "started", created: Date.now(), ip_addresses: { ip_address: [{ access: "public", family: "IPv4", address: `198.51.100.${n % 250}` }] } };
      upc.set(s.uuid, s);
      return [202, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})$/.exec(p))) {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      if (c.method === "DELETE") { upc.delete(m[1]); return [204, null]; }
      return [200, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})\/stop$/.exec(p)) && c.method === "POST") {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      s.state = "stopped";
      return [200, { server: s }];
    }
    return [404, { error: { message: `nep: ${c.method} ${p} onbekend` } }];
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      const raw = Buffer.concat(chunks).toString("utf8");
      const c: FakeCall = { method: req.method!, path: url.pathname + url.search, auth: String(req.headers.authorization ?? ""), body: raw ? JSON.parse(raw) : undefined };
      calls.push(c);
      const [status, body] = handle(c, url);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body == null ? "" : JSON.stringify(body));
    });
  });
  const listening = new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  return { calls, hz, upc, templates, listening, close: () => new Promise<void>((r) => server.close(() => r())) };
}
