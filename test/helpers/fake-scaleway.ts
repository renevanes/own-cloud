import http from "node:http";

export const SCW = { accessKey: "SCWEIGENAAR000000000", secretKey: "11111111-2222-3333-4444-555555555555" };

/** Alleen wat Mijn cloud gebruikt van de API van Scaleway: sleutels, projecten en servers met hun IP-adres en schijf. */
export function fakeScaleway() {
  let n = 0;
  const st = { servers: [] as any[], ips: [] as any[], schijven: [] as string[], kopieen: [] as any[], namen: {} as Record<string, string>, maten: {} as Record<string, number>, adresWeigert: false, vol: false, apps: [] as any[], projecten: [] as any[], policies: [] as any[], keys: [] as any[], weiger: false };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const u = new URL(req.url!, "http://x"), p = u.pathname, b = raw && !p.includes("/user_data/") ? JSON.parse(raw) : {};
      const uit = (s: number, j: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (!p.startsWith("/product-catalog/") && req.headers["x-auth-token"] !== SCW.secretKey && !((p.startsWith("/instance/") || p.startsWith("/billing/")) && st.keys.some((k) => k.secret_key === req.headers["x-auth-token"]))) return uit(401, {});
      if (p === `/iam/v1alpha1/api-keys/${SCW.accessKey}`) return uit(200, { access_key: SCW.accessKey, default_project_id: "proj-1" });
      if (p === "/account/v3/projects/proj-1") return uit(200, { id: "proj-1", organization_id: "org-1" });
      if (p === "/account/v3/projects") {
        if (req.method === "GET") return uit(200, { projects: st.projecten.filter((x) => !u.searchParams.get("name") || x.name === u.searchParams.get("name")) });
        if (st.weiger) return uit(403, { message: "insufficient permissions" });
        const x = { id: `proj-${st.projecten.length + 2}`, ...b }; st.projecten.push(x); return uit(200, x);
      }
      // Pas te lezen als er een beleid met BillingReadOnly voor de hele organisatie bij die sleutel hoort.
      if (p === "/billing/v2beta1/consumptions") return st.policies.some((x) => x.rules.some((r: any) => r.organization_id === "org-1" && r.permission_set_names.includes("BillingReadOnly"))) ? uit(200, { consumptions: [], total_count: 0 }) : uit(403, { type: "permissions_denied" });
      const z = /^\/instance\/v1\/zones\/[a-z]+-[a-z]+-\d/.exec(p)?.[0] ?? "-";
      if (p === `${z}/products/servers`) {
        // Zoals het echte antwoord op 24-12-2026: overal prijs 0, en meer dan 100 formaten.
        const maat = (ncpus: number, gb: number) => ({ ncpus, ram: gb * 1024 ** 3, arch: "x86_64", monthly_price: 0, hourly_price: 0 });
        if (u.searchParams.get("page") === "2") return uit(200, { servers: { "DEV1-S": maat(2, 2) } });
        return uit(200, { servers: { "DEV1-L": maat(4, 8), ...Object.fromEntries(Array.from({ length: 98 }, (_, i) => [`ANDERS-${i}`, maat(8, 32)])), "PLAY2-PICO": maat(1, 2) } });
      }
      if (p === "/product-catalog/v2alpha1/public-catalog/products") return uit(200, { products: Object.entries({ "DEV1-L": 42840000, "DEV1-S": 8980000, "PLAY2-PICO": 14280000 }).map(([offer_id, nanos]) => ({ properties: { instance: { offer_id } }, price: { retail_price: { currency_code: "EUR", units: 0, nanos } }, unit_of_measure: { unit: "hour", size: 1 } })) });
      if (p === "/marketplace/v2/local-images") return uit(200, { local_images: [{ id: "img-1" }] });
      if (p === `${z}/servers` && req.method === "GET") return uit(200, { servers: st.servers.filter((s) => !u.searchParams.has("tags") || s.tags.includes(u.searchParams.get("tags"))) });
      if (p === `${z}/ips`) { const ip = { id: `ip-${++n}`, address: `203.0.113.${n}` }; st.ips.push(ip); return uit(201, { ip }); }
      if (p === `${z}/servers`) {
        if (st.vol) return uit(400, { message: "out of stock" });
        const schijf = `schijf-${++n}`; st.schijven.push(schijf);
        const s = { id: `srv-${n}`, state: "stopped", ...b, get public_ips() { return st.ips.filter((i) => i.server?.id === this.id); }, volumes: { 0: { id: schijf, ...b.volumes[0] } } };
        for (const i of st.ips) if (b.public_ips.includes(i.id)) i.server = { id: s.id };
        st.maten[schijf] = b.volumes[0].size; st.servers.push(s); return uit(201, { server: s });
      }
      const sm = /^\/instance\/v1\/zones\/nl-ams-1\/servers\/([^/]+)(\/.*)?$/.exec(p);
      if (sm) {
        const s = st.servers.find((x) => x.id === sm[1]);
        if (!s) return uit(404, {});
        if (sm[2] === "/user_data/cloud-init") { s.user_data = req.method === "DELETE" ? null : raw; res.writeHead(204); return res.end(); }
        if (sm[2] === "/user_data/eigen-slot" && req.method === "PATCH") { s.slot = raw; res.writeHead(204); return res.end(); }
        if (sm[2] === "/user_data") return uit(200, { user_data: [...(s.user_data ? ["cloud-init"] : []), ...(s.slot ? ["eigen-slot"] : [])] });
        if (!sm[2] && req.method === "GET") return uit(200, { server: s });
        if (!sm[2] && req.method === "PATCH") { if (s.state !== "stopped" && b.commercial_type) return uit(400, { message: "instance should be stopped" }); Object.assign(s, b); return uit(200, { server: s }); }
        if (!sm[2] || b.action === "terminate") {
          if (b.action === "terminate" && s.state !== "running") return uit(400, { message: "instance should be running" });
          st.servers = st.servers.filter((x) => x !== s); return uit(202, {});
        }
        if (b.action === "reboot") s.herstart = (s.herstart ?? 0) + 1;
        else s.state = b.action === "poweron" ? "running" : "stopped";
        return uit(202, {});
      }
      const im = /\/ips\/([^/]+)$/.exec(p);
      if (im && req.method === "GET") return uit(200, { ip: st.ips.find((i) => i.id === im[1]) });
      if (im && req.method === "PATCH") {
        if (st.adresWeigert && b.server) { st.adresWeigert = false; return uit(400, { message: "ip busy" }); }
        const ip = st.ips.find((i) => i.id === im[1]); ip.server = b.server ? { id: b.server } : null; return uit(200, { ip });
      }
      if (im) { st.ips = st.ips.filter((i) => i.id !== im[1]); res.writeHead(204); return res.end(); }
      const kl = /^\/block\/v1\/zones\/([a-z]+-[a-z]+-\d)\/snapshots$/.exec(p);
      if (kl && req.method === "GET") return uit(200, { snapshots: kl[1] === "nl-ams-1" ? st.kopieen : [] });
      if (p === "/block/v1/zones/nl-ams-1/snapshots") { const k = { id: `kopie-${++n}`, status: "creating", ...b }; st.kopieen.push(k); return uit(200, k); }
      const km = /^\/block\/v1\/zones\/nl-ams-1\/snapshots\/([^/]+)$/.exec(p);
      if (km && req.method === "DELETE") { st.kopieen = st.kopieen.filter((x) => x.id !== km[1]); res.writeHead(204); return res.end(); }
      if (km) { const k = st.kopieen.find((x) => x.id === km[1]); const nu = { ...k }; k.status = "available"; return uit(200, nu); }
      const vm = /^\/block\/v1\/zones\/nl-ams-1\/volumes\/([^/]+)$/.exec(p);
      const vl = /^\/block\/v1\/zones\/([a-z]+-[a-z]+-\d)\/volumes$/.exec(p);
      if (vl) return uit(200, { volumes: vl[1] !== "nl-ams-1" ? [] : st.schijven.map((id) => ({ id, name: st.namen[id] ?? "root", status: st.servers.some((s) => s.volumes[0].id === id) ? "in_use" : "available" })).filter((v) => v.name.includes(u.searchParams.get("name") ?? "")) });
      if (vm && req.method === "GET") return st.schijven.includes(vm[1]) ? uit(200, { id: vm[1], size: st.maten[vm[1]] }) : uit(404, {});
      if (vm && req.method === "PATCH") { st.namen[vm[1]] = b.name; return uit(200, { id: vm[1], name: b.name }); }
      if (vm) { st.schijven = st.schijven.filter((x) => x !== vm[1]); res.writeHead(204); return res.end(); }
      if (st.weiger) return uit(403, { message: "insufficient permissions" });
      if (p === "/iam/v1alpha1/applications") { if (req.method === "GET") return uit(200, { applications: st.apps }); const x = { id: `app-${st.apps.length + 1}`, ...b }; st.apps.push(x); return uit(200, x); }
      if (p === "/iam/v1alpha1/policies") { if (req.method === "GET") return uit(200, { policies: st.policies }); const x = { id: `pol-${st.policies.length + 1}`, ...b }; st.policies.push(x); return uit(200, x); }
      if (p === "/iam/v1alpha1/api-keys") {
        if (req.method === "GET") return uit(200, { api_keys: st.keys });
        const x = { access_key: `SCWCLOUD${String(st.keys.length + 1).padStart(12, "0")}`, secret_key: "99999999-2222-3333-4444-555555555555", ...b }; st.keys.push(x); return uit(200, x);
      }
      const m = /^\/iam\/v1alpha1\/api-keys\/(.+)$/.exec(p);
      const van = m && req.method === "GET" && st.keys.find((k) => k.access_key === m[1]); if (van) return uit(200, { ...van, secret_key: undefined });
      if (m && req.method === "DELETE") { st.keys = st.keys.filter((k) => k.access_key !== m[1]); res.writeHead(204); return res.end(); }
      return uit(404, {});
    });
  });
  const listening = new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  return { st, listening, close: () => new Promise<void>((r) => server.close(() => r())) };
}
