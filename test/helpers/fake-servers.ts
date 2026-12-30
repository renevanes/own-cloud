/**
 * Nep-Hetzner Cloud (/hz/…) en nep-UpCloud (/upc/…) voor de serverproxy van de Dienst. Alleen wat de adapters en de
 * proxy gebruiken, met labels zoals de echte API's (Hetzner: object, UpCloud: {label: [{key, value}]}).
 */
import http from "node:http";

export type FakeCall = { method: string; path: string; auth: string; body: any };

export function fakeServers(token = "dienst-token", extra: { bucket?: (naam: string) => void; bucketWeg?: (naam: string) => void; proefaccount?: boolean; vernieuwFaalt?: () => boolean; /** Het adres van nieuwe opslag. */ adres?: string; /** UpCloud kent in een eigen beleid alleen deze rechten. */ kent?: string[]; /** Een eigen account kan toch bij de opslag. */ ruim?: boolean } = {}) {
  const calls: FakeCall[] = [];
  let n = 100;
  const hz = new Map<string, any>();
  const upc = new Map<string, any>();
  const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const templates = [
    { uuid: "01000000-0000-4000-8000-000030240200", title: "Ubuntu Server 24.04 LTS (Noble Numbat)", access: "public", type: "template" },
    { uuid: "0aaaaaaa-0000-4000-8000-000000000001", title: "Ubuntu Server 24.04 kopie van de Dienst", access: "private", type: "template" },
  ];
  const schijven = new Map<string, any>();
  const schijf = (encrypted = "no", size = 25) => { const s = { uuid: uuid(), title: "root", type: "normal", encrypted, size }; schijven.set(s.uuid, s); return s.uuid; };
  const upcLabels = (s: any) => Object.fromEntries((s.labels?.label ?? []).map((l: any) => [l.key, l.value]));

  // UpCloud Managed Object Storage: instantie → buckets en gebruikers met beleid en sleutels (geheim alleen bij het maken).
  const diensten = new Map<string, any>();
  /** Eigen accounts naast het hoofdaccount: naam en wat er is opgegeven. */
  const accounts = new Map<string, any>();
  /** Wat een sleutel voor de opslag mag, zoals zijn beleid zegt. undefined: die sleutel is er niet. */
  const mag = (sleutel: string, actie: string, bucket: string): boolean | undefined => {
    for (const d of diensten.values()) for (const g of d.gebruikers.values()) if (g.keys.some((k: any) => k.access_key_id === sleutel))
      return g.policies.some(({ name }: any) => name === "ECSS3FullAccess" || (name === "ECSS3ReadOnlyAccess" && /^s3:(Get|List)/.test(actie))
        || (d.beleid.get(name)?.Statement ?? []).some((s: any) => s.Action.includes(actie) && s.Resource.some((r: string) => r === `arn:aws:s3:::${bucket}` || r === `arn:aws:s3:::${bucket}/*`)));
    return undefined;
  };
  const opslag = (c: FakeCall, p: string, force: boolean): [number, unknown] => {
    if (p === "/regions") return [200, [{ name: "apac-1" }, { name: "europe-1" }, { name: "europe-2" }]];
    if (p === "" && c.method === "GET") return [200, [...diensten.values()].map((d) => d.dienst)];
    if (p === "" && c.method === "POST") {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(c.body.name) || !c.body.region) return [400, { title: "Validation error" }];
      const dienst = { uuid: uuid(), ...c.body, operational_state: "pending", endpoints: [] };
      diensten.set(dienst.uuid, { dienst, buckets: [] as string[], gebruikers: new Map<string, any>(), beleid: new Map<string, any>() });
      return [201, dienst];
    }
    const [, id, soort, naam, sub, sleutel] = p.split("/");
    const d = diensten.get(id);
    if (!d) return [404, { title: "not found" }];
    if (!soort && c.method === "DELETE") {
      // Zonder force alleen als er geen buckets en gebruikers meer zijn. Daarna staat hij er nog even, als "delete-…".
      if (!force && (d.buckets.length || d.gebruikers.size)) return [400, { title: "The service still has buckets or users" }];
      d.dienst.operational_state = "delete-dns"; for (const b of d.buckets) extra.bucketWeg?.(b); return [204, null];
    }
    if (!soort) {
      // Zoals de echte API op 22-12-2026: tijdens het klaarzetten soms een 500.
      if (!d.haperde) { d.haperde = true; return [500, { title: "Your request could not be fulfilled due to a technical issue." }]; }
      const nu = { ...d.dienst };
      Object.assign(d.dienst, { operational_state: "running", endpoints: [{ domain_name: extra.adres ?? "nep.upcloudobjects.com", mode: "api", type: "public" }] });
      return [200, nu];
    }
    if (soort === "buckets") {
      if (c.method === "GET") return [200, d.buckets.map((name: string) => ({ name }))];
      if (c.method === "DELETE") { d.buckets = d.buckets.filter((b: string) => b !== naam); extra.bucketWeg?.(naam); return [204, null]; } // met alles erin
      d.buckets.push(c.body.name); extra.bucket?.(c.body.name);
      return [201, { name: c.body.name }];
    }
    if (soort === "policies") {
      if (c.method === "POST") {
        const doc = JSON.parse(decodeURIComponent(c.body.document));
        if (extra.kent && doc.Statement.some((s: any) => s.Action.some((a: string) => !extra.kent!.includes(a)))) return [400, { title: "Validation error", detail: "invalid action" }];
        d.beleid.set(c.body.name, doc); return [201, { name: c.body.name }];
      }
      return naam && !d.beleid.has(naam) ? [404, { title: "not found" }] : [200, { name: naam }];
    }
    if (soort === "users" && !naam && c.method === "GET") return [200, [...d.gebruikers.keys()].map((username) => ({ username }))];
    if (soort === "users" && !naam) { d.gebruikers.set(c.body.username, { policies: [], keys: [] }); return [201, { username: c.body.username }]; }
    const g = d.gebruikers.get(naam);
    if (!g) return [404, { title: "not found" }];
    if (!sub) return [200, { username: naam }];
    if (sub === "policies") {
      if (c.method === "GET") return [200, g.policies];
      if (c.method === "DELETE") { g.policies = g.policies.filter((x: any) => x.name !== sleutel); return [204, null]; }
      if (!/^ECSS3/.test(c.body.name) && !d.beleid.has(c.body.name)) return [404, { title: "policy not found" }];
      g.policies.push({ name: c.body.name }); return [200, null];
    }
    if (c.method === "GET") return [200, g.keys.map((k: any) => ({ access_key_id: k.access_key_id, status: "Active" }))];
    if (c.method === "DELETE") { g.keys = g.keys.filter((k: any) => k.access_key_id !== sleutel); return [204, null]; }
    const k = { access_key_id: `AK${++n}`, secret_access_key: `geheim-${n}`, status: "Active" };
    g.keys.push(k);
    return [201, k];
  };

  /** Plekken bij Hetzner waar even geen server over is, en met welke code dat gaat (die staat niet in de documentatie, dus elke 4xx of 5xx kan). */
  const op = new Map<string, number>();
  const handle = (c: FakeCall, url: URL): [number, unknown] => {
    const p = url.pathname, [naam, woord] = c.auth.startsWith("Basic ") ? Buffer.from(c.auth.slice(6), "base64").toString().split(":") : [], eigen = !!naam && accounts.get(naam)?.password === woord && p.startsWith("/upc/");
    if (c.auth !== `Bearer ${token}` && !eigen) return [401, { error: { code: "unauthorized", message: "invalid token" } }];
    // Een eigen account kan alleen waar het toegang toe kreeg: niet bij andere accounts, en niet bij de opslag.
    if (eigen && (p.startsWith("/upc/account/") || (p.startsWith("/upc/object-storage-2") && !extra.ruim))) return [403, { error: { error_code: "FORBIDDEN", error_message: "forbidden" } }];
    let m: RegExpExecArray | null;
    // ── Hetzner ──
    if (p === "/hz/server_types") return [200, { server_types: [
      { name: "cx23", cores: 2, memory: 4, architecture: "x86", deprecation: null, prices: [{ location: "fsn1", price_monthly: { gross: "4.0000" } }, { location: "hel1", price_monthly: { gross: "4.0000" } }] },
      { name: "cx33", cores: 4, memory: 8, architecture: "x86", deprecation: null, prices: [{ location: "fsn1", price_monthly: { gross: "7.0000" } }] },
    ] }];
    if (p === "/hz/servers" && c.method === "GET") {
      const sel = url.searchParams.get("label_selector");
      const want = sel ? sel.split(",").map((x) => x.split("=")) : [];
      const list = [...hz.values()].filter((s) => want.every(([k, v]) => (v === undefined ? k in s.labels : s.labels[k] === v)));
      const per = Math.min(Number(url.searchParams.get("per_page")) || 25, 50), page = Number(url.searchParams.get("page")) || 1;
      return [200, { servers: list.slice((page - 1) * per, page * per), meta: { pagination: { page, per_page: per, next_page: page * per < list.length ? page + 1 : null, total_entries: list.length } } }];
    }
    if (p === "/hz/servers" && c.method === "POST") {
      if (op.has(c.body.location)) return [op.get(c.body.location)!, { error: { code: "resource_unavailable", message: "the requested resource is currently unavailable" } }];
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
      if (m[2] === "poweroff" || (m[2] === "shutdown" && !s.hangt)) s.status = "off";
      if (m[2] === "poweron") s.status = "running";
      if (m[2] === "change_dns_ptr") s.ptr = c.body.dns_ptr;
      return [201, { action: { id: ++n, command: m[2] } }];
    }
    // ── UpCloud ──
    if (p === "/upc/account") return [200, { account: { username: "dienst-hoofdaccount", credits: 1000 } }];
    if (p === "/upc/account/list") return [200, { accounts: { account: [{ username: "dienst-hoofdaccount", type: "main" }, ...[...accounts.keys()].map((username) => ({ username, type: "sub" }))] } }];
    if (p === "/upc/account/details/dienst-hoofdaccount") return [200, { account: { username: "dienst-hoofdaccount", email: "proef@voorbeeld.test", phone: "+31.201234567", currency: "EUR", language: "nl", timezone: "Europe/Amsterdam" } }];
    if (p === "/upc/account/sub" && c.method === "POST") {
      const s = c.body.sub_account;
      if (!s.username || !s.password || !s.email || !s.phone || accounts.has(s.username)) return [400, { error: { error_code: "INVALID", error_message: "invalid" } }];
      // De echte API weigert het zonder deze lijst, ook al noemt de documentatie hem niet verplicht (gezien op 30-12-2026).
      if (!Array.isArray(s.ip_filters?.ip_filter)) return [400, { error: { error_code: "IP_FILTERS_INVALID", error_message: "The attribute ip_filters has an invalid value." } }];
      accounts.set(s.username, s); return [204, null];
    }
    if ((m = /^\/upc\/account\/sub\/([a-z0-9]+)$/.exec(p)) && c.method === "DELETE") return accounts.delete(m[1]) ? [204, null] : [404, { error: { error_message: "not found" } }];
    // Alleen Frankfurt heeft een prijs; elders is hij onbekend.
    if (p === "/upc/price") return [200, { prices: { zone: [{ name: "de-fra1", "server_plan_2xCPU-4GB": { amount: 1, price: 2.5 } }] } }];
    if (p === "/upc/plan") return [200, { plans: { plan: [{ name: "1xCPU-1GB", core_number: 1, memory_amount: 1024 }, { name: "2xCPU-4GB", core_number: 2, memory_amount: 4096 }] } }];
    if (p.startsWith("/upc/object-storage-2")) return opslag(c, p.slice("/upc/object-storage-2".length), url.searchParams.get("force") === "true");
    if (p === "/upc/storage/template") return [200, { storages: { storage: templates } }];
    if (p === "/upc/storage/private") return [200, { storages: { storage: [...schijven.values()].map(({ servers: _, ...s }) => s) } }];
    if ((m = /^\/upc\/storage\/([0-9a-f-]{36})$/.exec(p)) && schijven.has(m[1])) {
      const s = schijven.get(m[1]);
      if (c.method === "DELETE") { schijven.delete(m[1]); return [204, null]; }
      if (c.method === "PUT") Object.assign(s, c.body.storage);
      const aan = [...upc.values()].filter((x) => x.storage_devices.storage_device.some((d: any) => d.storage === s.uuid)).map((x) => x.uuid);
      return [200, { storage: { ...s, servers: { server: aan } } }];
    }
    if ((m = /^\/upc\/storage\/([0-9a-f-]{36})$/.exec(p))) {
      const t = templates.find((x) => x.uuid === m![1]);
      return t ? [200, { storage: t }] : [404, { error: { error_code: "STORAGE_NOT_FOUND", error_message: "not found" } }];
    }
    if (p === "/upc/server" && c.method === "GET") {
      const want = url.searchParams.getAll("label").map((x) => { const i = x.indexOf("="); return i < 0 ? [x] : [x.slice(0, i), x.slice(i + 1)]; });
      const list = [...upc.values()].filter((s) => want.every(([k, v]) => (v === undefined ? k in upcLabels(s) : upcLabels(s)[k] === v))), van = Number(url.searchParams.get("offset")) || 0;
      return [200, { servers: { server: list.slice(van, van + (Number(url.searchParams.get("limit")) || 100)) } }];
    }
    if (p === "/upc/server" && c.method === "POST") {
      const s = { ...structuredClone(c.body.server), uuid: uuid(), state: "started", created: Date.now(), ip_addresses: { ip_address: [{ access: "public", family: "IPv4", address: `198.51.100.${n % 250}` }] } };
      for (const d of s.storage_devices.storage_device) Object.assign(d, { type: "disk", address: "virtio:0", storage: schijf(d.encrypted, Number(d.size) || 25) });
      upc.set(s.uuid, s);
      return [202, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})$/.exec(p))) {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      if (c.method === "DELETE") { if (url.searchParams.get("storages") === "1") for (const d of s.storage_devices.storage_device) schijven.delete(d.storage); upc.delete(m[1]); return [204, null]; }
      if (c.method === "PUT") Object.assign(s, c.body.server);
      return [200, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})\/firewall_rule$/.exec(p))) {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      if (extra.proefaccount && c.method === "PUT") return [403, { error: { error_code: "TRIAL_FIREWALL", error_message: "Trial mode firewall cannot be modified." } }];
      // De echte API geeft ook lege velden terug.
      if (c.method === "PUT") s.regels = c.body.firewall_rules.firewall_rule.map((r: any) => ({ comment: "", icmp_type: "", source_port_start: "", source_port_end: "", ...r }));
      return [200, { firewall_rules: { firewall_rule: s.regels ?? [] } }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})\/(start|rebuild|storage\/detach|storage\/attach)$/.exec(p)) && c.method === "POST") {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      if (s.state !== "stopped") return [409, { error: { error_code: "SERVER_STATE_ILLEGAL", error_message: "state" } }];
      const devs = s.storage_devices.storage_device;
      if (m[2] === "start") s.state = "started";
      if (m[2] === "storage/detach") s.storage_devices.storage_device = devs.filter((d: any) => d.address !== c.body.storage_device.address);
      if (m[2] === "storage/attach") devs.push({ ...c.body.storage_device });
      if (m[2] === "rebuild") {
        const r = c.body.server_rebuild;
        if (!devs.some((d: any) => d.storage === r.detach_disk)) return [404, { error: { error_code: "STORAGE_NOT_FOUND", error_message: "disk" } }];
        s.storage_devices.storage_device = [];
        // Zoals de echte API op 23-12-2026: bij een fout is de oude schijf al los.
        if (extra.vernieuwFaalt?.()) return [409, { error: { error_code: "SERVER_STATE_ILLEGAL", error_message: "state" } }];
        s.storage_devices.storage_device = [{ type: "disk", address: "virtio:0", storage: schijf(r.encrypted) }];
        s.user_data = r.user_data;
      }
      return [202, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})\/stop$/.exec(p)) && c.method === "POST") {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      s.state = "stopped";
      return [200, { server: s }];
    }
    if ((m = /^\/upc\/server\/([0-9a-f-]{36})\/restart$/.exec(p)) && c.method === "POST") {
      const s = upc.get(m[1]);
      if (!s) return [404, { error: { error_code: "SERVER_NOT_FOUND", error_message: "not found" } }];
      const r = c.body?.restart_server ?? {};
      if (r.stop_type !== "hard" && !r.timeout) return [400, { error: { error_code: "TIMEOUT_MISSING", error_message: "timeout" } }];
      s.herstart = (s.herstart ?? 0) + 1;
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
  return { calls, op, hz, upc, schijven, diensten, accounts, mag, templates, listening, close: () => new Promise<void>((r) => server.close(() => r())) };
}
