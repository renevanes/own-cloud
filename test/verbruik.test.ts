/** Verbruik en rekening bij aanbieders (src/cluster/verbruik.ts): wat elke adapter leest, bewaren per maand, en zelf uitrekenen waar het niet kan. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-verbruik-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { registerAdapter, getAdapter } = await import("../src/cluster/adapters.js");
const { ditVerbruik, maandTotaal, maanden, rekeningVan, schat, verbruikRonde, vergeetGevraagd } = await import("../src/cluster/verbruik.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { db.exec("DELETE FROM verbruik; DELETE FROM aanbieder_rekening"); vergeetGevraagd(); });

type T = { after: (f: () => void) => void };
async function nep(t: T, env: string[], antwoord: (u: URL, body: any, method: string) => any) {
  const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => { let body: any = b; try { body = JSON.parse(b); } catch { /* formulier */ } const r = antwoord(new URL(req.url!, "http://x"), body, req.method!); res.writeHead(r === undefined ? 404 : r?.status ?? 200, { "content-type": "application/json" }); res.end(JSON.stringify(r?.json ?? r ?? {})); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => { srv.close(); for (const e of env) delete process.env[e]; });
  for (const e of env) process.env[e] = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}
const lees = (id: string, velden: Record<string, string>, maand = "2026-11") => getAdapter(id)!.servers!.account!(velden, maand);

test("Scaleway: alle regels van je project, per soort, en uitleg als de sleutel het niet mag", async (t) => {
  let mag = true; const gevraagd: string[] = [];
  const r = (product_name: string, units: number, nanos: number, currency_code = "EUR", resource_name?: string, consumer_id?: string) => ({ product_name, category_name: "x", resource_name, consumer_id, value: { currency_code, units, nanos } });
  await nep(t, ["EIGEN_SCW_API"], (u) => { gevraagd.push(u.search); return u.pathname !== "/billing/v2beta1/consumptions" ? undefined : !mag ? { status: 403, json: { type: "permissions_denied" } }
    : { consumptions: u.searchParams.get("page") === "1" ? [r("DEV1-S Instance", 6, 420000000, "EUR", "web", "srv-1"), r("Object Storage Standard Multi-AZ", 0, 160000000), r("Block Storage 5K", 2, 150000000), r("Flexible IPv4 address", 2, 920000000), ...Array.from({ length: 96 }, () => r("Egress", 0, 0))] : [r("Object Storage Glacier", 0, 40000000)], total_count: 101 }; });
  const f = { secretKey: "k", projectId: "p 1" };
  assert.deepEqual(await lees("scaleway", f), { spent: 11.69, balance: null, posten: [{ naam: "Servers", bedrag: 6.42 }, { naam: "Internetadressen", bedrag: 2.92 }, { naam: "Schijven", bedrag: 2.15 }, { naam: "Opslag", bedrag: 0.2 }], delen: [{ id: "srv-1", naam: "web", bedrag: 6.42 }] });
  assert.match(gevraagd[0], /project_id=p%201&billing_period=2026-11&page=1/);
  mag = false; const x = await lees("scaleway", f); assert.deepEqual([x.spent, x.balance], [null, null]); assert.match(x.uitleg!, /BillingReadOnly/);
});

test("UpCloud: tegoed, totaal en de verdeling; een storing is een fout en geen nul", async (t) => {
  let stuk = false;
  await nep(t, ["EIGEN_UPCLOUD_API"], (u) => (stuk ? { status: 500, json: {} } : u.pathname.endsWith("/account") ? { account: { credits: 1234.5 } } : u.pathname.endsWith("/billing/summary/2026-11")
    ? { currency: "EUR", total_amount: 20.4, servers: { total_amount: 15.4, server: { total_amount: 15.4, resources: [{ resource_id: "srv-a", amount: 15.4, details: [{ plan: "2xCPU-4GB" }] }] } }, managed_object_storages: { total_amount: 5, managed_object_storage: { total_amount: 5, resources: [{ resource_id: "os-1", amount: 5 }] } } } : undefined));
  assert.deepEqual(await lees("upcloud", { token: "t" }), { balance: 12.35, spent: 20.4, posten: [{ naam: "Servers", bedrag: 15.4 }, { naam: "Opslag", bedrag: 5 }], delen: [{ id: "srv-a", naam: "2xCPU-4GB", bedrag: 15.4 }, { id: "os-1", naam: "os-1", bedrag: 5 }] });
  stuk = true; await assert.rejects(lees("upcloud", { token: "t" }));
});

test("OVHcloud: een afgelopen maand via de geschiedenis, zonder iets dubbel te tellen", async (t) => {
  const deze = new Date().toISOString().slice(0, 7);
  await nep(t, ["EIGEN_OVH_API"], (u) => (u.pathname === "/auth/time" ? 1 : u.pathname.endsWith("/usage/history") ? [{ id: "u1", period: { from: "2026-11-01T00:00:00Z" } }, { id: "u2", period: { from: "2026-12-01T00:00:00Z" } }]
    : u.pathname.endsWith("/usage/history/u1") ? { id: "u1", period: { from: "x" }, hourlyUsage: { instance: [{ totalPrice: 7.5, details: [{ totalPrice: 7.5 }] }], storage: [{ type: "standard", totalPrice: { value: 1.2, currencyCode: "EUR" } }] }, resourcesUsage: [{ type: "publicip", totalPrice: 1.97 }] }
    : u.pathname.endsWith("/usage/current") ? { hourlyUsage: { instance: [{ reference: "b3-8", totalPrice: 3, details: [{ instanceId: "i-1", totalPrice: 3 }] }] } }
    : u.pathname.endsWith("/usage/forecast") ? { totalPrice: { value: 9.5, currencyCode: "EUR" } } : undefined));
  const f = { appKey: "a", appSecret: "b", consumerKey: "c", projectId: "p" };
  const x = await lees("ovh", f); assert.equal(x.spent, 10.67); assert.deepEqual(x.posten!.slice(0, 1).concat(x.posten!.filter((p) => p.naam === "Opslag")), [{ naam: "Servers", bedrag: 7.5 }, { naam: "Opslag", bedrag: 1.2 }]);
  const nu = await lees("ovh", f, deze); assert.equal(nu.spent, 3); assert.deepEqual(nu.delen, [{ id: "i-1", naam: "b3-8", bedrag: 3 }]); assert.equal(nu.verwacht, 9.5);
  assert.equal((await lees("ovh", f, "2026-10")).spent, null, "die maand kent hij niet");
});

test("IONOS, Infomaniak en Elastx zeggen niet meer dat verbruik lezen niet bestaat", async () => {
  assert.match(getAdapter("ionos")!.servers!.accountUitleg!, /kan verbruik/);
  assert.match(getAdapter("infomaniak")!.servers!.accountUitleg!, /reader/);
  assert.match(getAdapter("elastx")!.servers!.accountUitleg!, /vier uur/);
  assert.equal(getAdapter("ionos")!.servers!.account, undefined);
});

test("Azure: per dienst, alleen in euro's, en uitleg zonder recht", async (t) => {
  let munt = "EUR", mag = true, vraag: any;
  await nep(t, ["EIGEN_AZURE_LOGIN", "EIGEN_AZURE_API"], (u, b) => { if (u.pathname.endsWith("/token")) return { access_token: "x", expires_in: 3600 }; if (!mag) return { status: 403, json: { error: { code: "AuthorizationFailed", message: "nee" } } }; vraag = b;
    return u.pathname.endsWith("/providers/Microsoft.CostManagement/query") ? { properties: { columns: [{ name: "PreTaxCost" }, { name: "ServiceName" }, { name: "Currency" }], rows: [[12.5, "Virtual Machines", munt], [1.25, "Storage", munt]] } } : undefined; });
  const f = { tenantId: "t", clientId: "c", clientSecret: "s", subscriptionId: "sub" };
  assert.deepEqual(await lees("azure", f), { spent: 13.75, balance: null, posten: [{ naam: "Servers", bedrag: 12.5 }, { naam: "Schijven", bedrag: 1.25 }] });
  assert.deepEqual(vraag.timePeriod, { from: "2026-11-01T00:00:00Z", to: "2026-11-30T23:59:59Z" });
  munt = "USD"; assert.match((await lees("azure", f)).uitleg!, /euro/); mag = false; assert.match((await lees("azure", f)).uitleg!, /Cost Management Reader/);
});

const NU = Date.UTC(2026, 11, 27, 12), UUR = 3600e3;
function cloud(t: T) {
  const st = { vragen: [] as string[], uitleg: "", stuk: false, per: { "2026-12": 9, "2026-11": 20, "2026-10": 4 } as Record<string, number> };
  const basis = { owner: "", home: "NL", signupUrl: "https://aanbieder.test", keyHelp: "", fields: [], testOnly: true } as const, servers = { regions: [], create: () => { throw new Error("niet echt"); }, fetchSizes: async () => [] };
  t.after(registerAdapter({ ...basis, id: "open", name: "Open", servers: { ...servers, account: async (_f, m) => { st.vragen.push(m); if (st.stuk) throw new Error("weg"); return st.uitleg ? { spent: null, balance: null, uitleg: st.uitleg } : { spent: st.per[m] ?? null, balance: 50, posten: [{ naam: "Servers", bedrag: st.per[m] ?? 0 }] }; } } }));
  t.after(registerAdapter({ ...basis, id: "dicht", name: "Dicht", servers: { ...servers, accountUitleg: "Dicht laat het niet zien." } }));
  return { st, svc: { db, cfg: { providers: { open: { token: "t" }, dicht: { token: "t" } }, stores: [] } } as any };
}

test("bewaren: deze maand hooguit elk uur vragen, en eerdere maanden één keer ophalen tot ze vaststaan", async (t) => {
  const { st, svc } = cloud(t);
  assert.deepEqual(await ditVerbruik(svc, "open", UUR, NU), { spent: 9, balance: 50, uitleg: undefined }); await ditVerbruik(svc, "open", UUR, NU + UUR / 2); assert.deepEqual(st.vragen, ["2026-12"]);
  st.stuk = true; assert.deepEqual((await ditVerbruik(svc, "open", UUR, NU + 2 * UUR)).spent, 9, "even weg: wat we hadden blijft staan"); st.stuk = false; st.vragen = [];
  await verbruikRonde(svc, NU); assert.deepEqual(st.vragen, ["2026-11", "2026-10", "2026-09"], "hooguit drie per keer");
  for (let i = 1; i < 5; i++) await verbruikRonde(svc, NU + i * UUR);
  assert.equal(st.vragen.length, 11); await verbruikRonde(svc, NU + 48 * UUR); assert.equal(st.vragen.length, 11, "alles staat vast");
  assert.deepEqual(maanden(svc).map((m) => [m.maand, m.bedrag, m.geschat]), [["2026-12", 9, false], ["2026-11", 20, false], ["2026-10", 4, false]]);
  assert.equal(maandTotaal(svc, "2026-11", NU), 20); assert.equal(maandTotaal(svc, "2026-12", Date.UTC(2027, 0, 2)), null, "een aanbieder kan er de eerste dagen nog iets bij zetten");
  st.per["2026-12"] = 11; await verbruikRonde(svc, Date.UTC(2027, 0, 6)); assert.equal(maandTotaal(svc, "2026-12", Date.UTC(2027, 0, 6)), 11);
});

test("zelf uitrekenen waar het niet kan: vanaf wanneer de server er staat, en verder zolang hij draait", async (t) => {
  const { st, svc } = cloud(t), p = (id: string, servers: number, storage: number) => ({ id, name: id, servers, storage, bytes: 0, total: servers + storage, source: "geschat" as const });
  st.uitleg = "Geef de sleutel het recht."; assert.equal((await ditVerbruik(svc, "open", UUR, NU)).uitleg, "Geef de sleutel het recht."); st.vragen = [];
  await verbruikRonde(svc, NU); assert.deepEqual(st.vragen, [], "zonder recht niet blijven vragen naar eerdere maanden");
  assert.equal((await ditVerbruik(svc, "dicht", 0, NU)).uitleg, "Dicht laat het niet zien.");
  const start = Date.UTC(2026, 11, 1), dag = 864e5;
  const een = schat(svc, p("dicht", 31, 0), [{ monthly: 31, created: start + 10 * dag }], start + 20 * dag)!; assert.equal(een.toFixed(2), "10.00", "tien dagen van een server van € 31");
  assert.equal(schat(svc, p("dicht", 31, 0), [], start + 20 * dag + 60_000), een, "niet elke minuut");
  assert.equal(schat(svc, p("dicht", 62, 31), [], start + 22 * dag)!.toFixed(2), "16.00", "twee dagen erbij voor de prijs van nu");
  const r = rekeningVan(svc, "dicht")!; assert.deepEqual([r.naam, r.uitleg, r.maanden[0].geschat, r.maanden[0].posten.map((x) => [x.naam, Math.round(x.bedrag)])], ["Dicht", "Dicht laat het niet zien.", true, [["Servers", 14], ["Opslag", 2]]]);
  schat(svc, p("open", 10, 0), [{ monthly: 10, created: 0 }], NU); assert.ok(maanden(svc).some((m) => m.naam === "Open" && m.geschat));
  st.uitleg = ""; await ditVerbruik(svc, "open", UUR, NU + UUR); assert.deepEqual(maanden(svc).filter((m) => m.naam === "Open").map((m) => [m.bedrag, m.geschat]), [[9, false]], "zodra het mag vervangt het echte bedrag de schatting");
  assert.equal(schat(svc, p("open", 10, 0), [], NU + 3 * UUR), null); assert.equal(rekeningVan(svc, "bestaat-niet"), null);
});
