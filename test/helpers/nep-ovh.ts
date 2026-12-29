/**
 * Nep-OVHcloud voor de Dienst: prijslijst, voorraad, winkelwagen, bestelling, VPS met taken, en de huur. Zoals beschreven op
 * developers.eu.ovhcloud.com/reference (29-12-2026). Elke vraag met een handtekening wordt nagerekend, dus een fout daarin valt op.
 */
import http from "node:http";
import { ovhSign } from "../../src/cluster/adapters/ovh.js";

export const OVH_SLEUTELS = { OVH_APP_KEY: "ak", OVH_APP_SECRET: "as-geheim", OVH_CONSUMER_KEY: "ck" };
type Taak = { id: number; type: string; state: string };
export interface NepVps { naam: string; dienstId: number; taken: Taak[]; script: string | null; image: string; reverse: Record<string, string>; aan: boolean; beleid: string; tot: string; vast: string | null; keren: number }

const plan = (planCode: string, naam: string, cpu: number, ram: number, schijf: number, maand: number, jaar: number) => ({
  planCode, invoiceName: naam, configurations: [{ name: "vps_datacenter", values: ["GRA", "SBG", "DE", "WAW", "BHS"] }, { name: "vps_os", values: ["Ubuntu 24.04"] }],
  pricings: [{ mode: "default", interval: 1, intervalUnit: "month", price: maand * 1e8, capacities: ["renew"] }, { mode: "upfront12", interval: 12, intervalUnit: "month", commitment: 12, price: jaar * 12 * 1e8 }],
  blobs: { technical: { cpu: { cores: cpu }, memory: { size: ram }, storage: { disks: [{ capacity: schijf }] } } },
});

export function nepOvh() {
  const calls: { method: string; path: string; body: any }[] = [], vps = new Map<string, NepVps>(), bestellingen = new Map<number, { status: string; vps: string[]; item: any }>(), wagens = new Map<string, any>();
  const stand = { leverMeteen: false, op: new Set<string>(), checkout: "goed" as "goed" | "kapot" | "nee", opslag: 1, rechten: null as null | { method: string; path: string }[] };
  let n = 1000;
  const taak = (v: NepVps, type: string, state = "doing") => { const t = { id: ++n, type, state }; v.taken.push(t); return { ...t, progress: 0 }; };
  const lever = (nr: number) => {
    const b = bestellingen.get(nr)!, naam = `vps-${(++n).toString(16)}.vps.ovh.net`;
    vps.set(naam, { naam, dienstId: ++n, taken: [], script: null, image: "", reverse: {}, aan: true, beleid: "empty", tot: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), vast: null, keren: 0 });
    b.status = "delivered"; b.vps = [naam];
    return vps.get(naam)!;
  };
  const doe = (method: string, p: string, q: URLSearchParams, body: any): [number, unknown] => {
    if (p === "/order/catalog/public/vps") return [200, { plans: [plan("vps-2027-model1", "VPS-1 2027", 2, 4, 40, 4.49 * stand.opslag, 3.81), plan("vps-2027-model2", "VPS-2 2027", 4, 8, 75, 7.99, 6.79)] }];
    if (p === "/vps/order/rule/datacenter") return [200, { datacenters: ["GRA", "SBG", "DE", "WAW"].map((d) => ({ code: d, datacenter: d, daysBeforeDelivery: 0, status: "available", linuxStatus: stand.op.has(d) ? "out-of-stock" : "available" })) }];
    if (p === "/auth/currentCredential") return [200, { status: "validated", rules: stand.rechten ?? ["GET", "POST", "PUT", "DELETE"].map((m) => ({ method: m, path: "/*" })) }];
    const wagen = /^\/order\/cart(?:\/([^/]+)(\/.*)?)?$/.exec(p);
    if (wagen) {
      if (!wagen[1]) { const id = `wagen-${++n}`; wagens.set(id, { cartId: id, items: [], configuratie: {} }); return [200, { cartId: id }]; }
      const w = wagens.get(wagen[1]); if (!w) return [404, { message: "Cart not found" }];
      if (method === "DELETE") { wagens.delete(wagen[1]); return [200, null]; }
      if (wagen[2] === "/assign") return [200, null];
      if (wagen[2] === "/vps") { w.items.push(body); return [200, { itemId: 7 }]; }
      if (/^\/item\/7\/configuration$/.test(wagen[2])) { w.configuratie[body.label] = body.value; return [200, { id: 1, ...body }]; }
      if (wagen[2] === "/checkout") {
        const prijs = { prices: { withoutTax: { value: 4.49 * stand.opslag, currencyCode: "EUR" } } };
        if (method === "GET") return [200, { ...prijs, orderId: null }];
        if (stand.checkout === "nee") return [400, { message: "No preferred payment method" }];
        const nr = ++n; bestellingen.set(nr, { status: "checking", vps: [], item: { ...w.items[0], ...w.configuratie, ...body } });
        if (stand.checkout === "kapot") return [500, { message: "Internal server error" }];
        if (stand.leverMeteen) lever(nr);
        return [200, { ...prijs, orderId: nr }];
      }
    }
    const best = /^\/me\/order\/(\d+)\/(status|details)(?:\/(\d+))?$/.exec(p);
    if (best) {
      const b = bestellingen.get(Number(best[1])); if (!b) return [404, { message: "Order not found" }];
      return [200, best[2] === "status" ? b.status : best[3] ? { orderDetailId: Number(best[3]), description: "VPS", domain: b.vps[0] ?? "*001" } : [1]];
    }
    const dienst = /^\/services\/(\d+)$/.exec(p);
    if (dienst) { const v = [...vps.values()].find((x) => x.dienstId === Number(dienst[1])); if (!v) return [404, { message: "Service not found" }]; v.beleid = body.terminationPolicy; return [200, null]; }
    const m = /^\/vps\/([^/]+)(\/.*)?$/.exec(p), v = m ? vps.get(m[1]) : undefined;
    if (!m) return [404, { message: "Got an invalid (or empty) URL" }];
    if (!v) return [404, { message: "This service does not exist" }];
    const rest = m[2] ?? "", nr = [...vps.keys()].indexOf(v.naam) + 1, t = /^\/tasks\/(\d+)$/.exec(rest), ip = /^\/ips\/(.+)$/.exec(rest);
    if (rest === "/tasks") return [200, v.taken.filter((x) => x.state === q.get("state")).map((x) => x.id)];
    if (t) { const x = v.taken.find((y) => y.id === Number(t[1])); return x ? [200, x] : [404, { message: "Task not found" }]; }
    if (rest === "/ips") return [200, [`51.0.0.${nr}`, `2001:41d0::${nr}`]];
    if (ip) { v.reverse[ip[1]] = body.reverse; return [200, null]; }
    if (rest === "/images/available") return [200, ["img-debian", "img-ubuntu"]];
    if (rest.startsWith("/images/available/")) return [200, { id: rest.slice(18), name: rest.endsWith("ubuntu") ? "Ubuntu 24.04" : "Debian 13" }];
    if (rest === "/serviceInfos") return [200, { serviceId: v.dienstId, expiration: v.tot, engagedUpTo: v.vast, status: "ok", renew: { automatic: true } }];
    if (rest === "/rebuild") {
      if (v.taken.some((x) => ["todo", "doing"].includes(x.state))) return [403, { message: "Action not available while there are running tasks on the VPS" }];
      Object.assign(v, { script: body.postInstallScript, image: body.imageId }); v.keren++;
      return [200, taak(v, "reinstallVm")];
    }
    if (["/start", "/stop", "/reboot"].includes(rest)) { if (rest !== "/reboot") v.aan = rest === "/start"; return [200, taak(v, `${rest.slice(1)}Vm`, "done")]; }
    return [404, { message: `${method} ${p} bestaat niet` }];
  };
  const OPEN = /^\/(auth\/time|order\/catalog\/|vps\/order\/rule\/)/;
  let url = "";
  const server = http.createServer((req, res) => {
    let tekst = "";
    req.on("data", (d) => (tekst += d)).on("end", () => {
      const u = new URL(req.url!, "http://x"), stuur = (s: number, j: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); }, p = decodeURIComponent(u.pathname);
      if (p === "/auth/time") return stuur(200, Math.floor(Date.now() / 1000) + 90); // hun klok loopt voor
      const tijd = Number(req.headers["x-ovh-timestamp"]);
      if (!OPEN.test(p) && (req.headers["x-ovh-signature"] !== ovhSign("as-geheim", "ck", req.method!, url + req.url, tekst, tijd) || Math.abs(tijd - Date.now() / 1000 - 90) > 30)) return stuur(400, { message: "Invalid signature" });
      const body = tekst ? JSON.parse(tekst) : undefined;
      calls.push({ method: req.method!, path: p, body });
      stuur(...doe(req.method!, p, u.searchParams, body));
    });
  });
  const listening = new Promise<string>((r) => server.listen(0, "127.0.0.1", () => { url = `http://127.0.0.1:${(server.address() as { port: number }).port}`; r(url); }));
  return {
    calls, vps, bestellingen, stand, listening, lever,
    /** Wat er echt gekocht is. */
    gekocht: () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/checkout")).length,
    klaar: (v: NepVps) => { for (const t of v.taken) t.state = "done"; },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
