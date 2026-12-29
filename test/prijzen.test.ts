/** De eigen prijslijst van je cloud (src/cluster/prijzen.ts): vanzelf nakijken, bewaren, wat er verandert, en schermen die niet hoeven te wachten. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-prijzen-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { registerAdapter, getAdapter } = await import("../src/cluster/adapters.js");
const { lijst, prijsRonde, prijzenOpnieuw, prijsStand, prijzenRoutes, serverPrijs, prijsBij, TOON } = await import("../src/cluster/prijzen.js");
const { pasToe } = await import("../src/cluster/aanbiedereigen.js");
const { klasse, opslagPrijs, zetOpslagPrijzen } = await import("../src/cluster/lagen.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { db.exec("DELETE FROM prijslijsten; DELETE FROM prijs_wijzigingen; DELETE FROM meldingen"); });

const UUR = 3600e3, NU = Date.UTC(2026, 11, 27, 12);
/** Een nagebootste aanbieder met twee plekken, en een cloud die er één server heeft. */
function proef(t: { after: (f: () => void) => void }) {
  const st = { vragen: 0, prijs: 5 as number | null, stuk: "" };
  t.after(registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }, { id: "b", label: "Bee", city: "Bee", country: "DE" }], create: () => { throw new Error("niet echt"); },
    fetchBij: async () => 0.6, fetchSizes: async (_f, r) => { st.vragen++; if (st.stuk) throw new Error(st.stuk); return [{ size: "s", label: "", ramGb: 2, cpus: 1, monthly: st.prijs }, { size: "m", label: "", ramGb: 4, cpus: 2, monthly: st.prijs === null ? null : r === "a" ? 9 : 8 }]; } } }));
  const inst = new Map<string, string>();
  const svc = { db, raft: { isLeader: () => true }, opslagMaten: [], getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v),
    nodes: () => [{ id: "n1", provider: "proef", region: "a", size: "s", monthly_cost: 4 }], cfg: { providers: { proef: { token: "geheim-token" } }, stores: [] as unknown[] } } as any;
  return { st, svc, inst };
}
const wijzigingen = () => db.prepare("SELECT regio, wat, oud, nieuw FROM prijs_wijzigingen ORDER BY id").all();
const berichten = () => db.prepare("SELECT soort, tekst, telefoon, computer FROM meldingen ORDER BY id").all() as { soort: string; tekst: string; telefoon: number; computer: number }[];

test("de leider haalt alles één keer op, en daarna pas weer als het aan de beurt is", async (t) => {
  const { st, svc, inst } = proef(t);
  await prijsRonde(svc, NU); assert.equal(st.vragen, 2, "beide plekken");
  await prijsRonde(svc, NU + 23 * UUR); assert.equal(st.vragen, 2);
  assert.equal((await lijst(svc, "proef", "a", TOON, NU + 23 * UUR))!.sizes[0].monthly, 5); assert.equal(st.vragen, 2, "een scherm vraagt niets aan de aanbieder");
  await prijsRonde(svc, NU + 24 * UUR); assert.equal(st.vragen, 4);
  inst.set("prijzen_uren", "6"); await prijsRonde(svc, NU + 30 * UUR); assert.equal(st.vragen, 6, "vaker nakijken kan");
  await lijst(svc, "proef", "a", 10 * 60_000, NU + 31 * UUR); assert.equal(st.vragen, 7, "vlak voor geld uitgeven altijd vers");
  assert.deepEqual([serverPrijs(svc, svc.nodes()[0]), prijsBij(svc, "proef", "a")], [5, 0.6], "de prijs van nu, niet die van bij het maken");
  assert.deepEqual(prijsStand(svc), { nagekeken: NU + 30 * UUR, mis: [] });
});

test("een andere prijs: onthouden, en alleen een stil bericht als je het gebruikt", async (t) => {
  const { st, svc } = proef(t);
  await prijsRonde(svc, NU); assert.deepEqual([wijzigingen(), berichten()], [[], []], "de eerste keer is niets anders");
  st.prijs = 6.5; await prijsRonde(svc, NU + 24 * UUR);
  assert.deepEqual(wijzigingen(), [{ regio: "a", wat: "s", oud: 5, nieuw: 6.5 }, { regio: "b", wat: "s", oud: 5, nieuw: 6.5 }]);
  const b = berichten(); assert.equal(b.length, 1); assert.equal(b[0].soort, "kosten.prijs"); assert.deepEqual([b[0].telefoon, b[0].computer], [0, 0]);
  assert.equal(b[0].tekst, "Je server in Aa kost nu € 6,50 per maand. Dat was € 5,00.");
  await prijsRonde(svc, NU + 48 * UUR); assert.equal(wijzigingen().length, 2, "daarna blijft het stil");
});

test("zelf iets aangepast bij een aanbieder: meteen opnieuw, zonder bericht, en wat er niet meer is gaat weg", async (t) => {
  const { st, svc } = proef(t);
  await prijsRonde(svc, NU); st.prijs = 9; await prijzenOpnieuw(svc, "proef", NU + UUR);
  assert.deepEqual([(await lijst(svc, "proef", "a", TOON, NU + UUR))!.sizes[0].monthly, st.vragen, wijzigingen(), berichten()], [9, 4, [], []]);
  getAdapter("proef")!.servers!.regions.pop(); await prijsRonde(svc, NU + 2 * UUR);
  assert.deepEqual(db.prepare("SELECT regio FROM prijslijsten").all(), [{ regio: "a" }]);
  // Vult de eigenaar zelf een opslagprijs in, dan telt de opgehaalde prijs niet meer.
  const plek = { name: "proef-a", region: "a" } as never;
  zetOpslagPrijzen("proef", "a", { gewoon: 0.02 }); await prijsRonde(svc, NU + 3 * UUR); assert.equal(opslagPrijs(plek, "gewoon"), null);
});

test("een eigen prijs is alles bij elkaar, en weghalen geeft de prijs van de aanbieder terug", async (t) => {
  const { st, svc } = proef(t), zet = (x: object) => pasToe(JSON.stringify({ zelf: [], aanpassing: { proef: x } })); t.after(() => void pasToe(null));
  await prijsRonde(svc, NU);
  zet({ prijzen: { s: 7 }, uit: ["b"] }); await prijzenOpnieuw(svc, "proef", NU + UUR);
  const eigen = (await lijst(svc, "proef", "a", TOON, NU + UUR))!; assert.equal((eigen.sizes[0].monthly! + eigen.bij).toFixed(2), "7.00"); assert.deepEqual([wijzigingen(), berichten()], [[], []]);
  assert.deepEqual(db.prepare("SELECT regio FROM prijslijsten").all(), [{ regio: "a" }], "een locatie die uit staat wordt niet meer nagekeken");
  st.prijs = null; zet({}); await prijzenOpnieuw(svc, "proef", NU + 2 * UUR); assert.equal((await lijst(svc, "proef", "a", TOON, NU + 2 * UUR))!.sizes[0].monthly, null);
});

test("lukt het niet, dan blijft de oude lijst staan en probeert hij het na een uur weer", async (t) => {
  const { st, svc } = proef(t);
  await prijsRonde(svc, NU);
  st.stuk = "401 unauthorized"; await prijsRonde(svc, NU + 24 * UUR);
  assert.deepEqual(prijsStand(svc), { nagekeken: NU, mis: ["Proef"] });
  assert.equal((await lijst(svc, "proef", "a", TOON, NU + 25 * UUR))!.at, NU);
  assert.equal(await lijst(svc, "proef", "a", 10 * 60_000, NU + 24.5 * UUR), null, "voor geld uitgeven is oud niet goed genoeg");
  st.stuk = ""; st.prijs = null; await prijsRonde(svc, NU + 26 * UUR);
  assert.equal(serverPrijs(svc, svc.nodes()[0]), 5, "formaten zonder ene prijs vervangen de prijzen niet");
  st.prijs = 5; const n = st.vragen; await prijsRonde(svc, NU + 26.5 * UUR); assert.equal(st.vragen, n, "nog geen uur later"); await prijsRonde(svc, NU + 27.1 * UUR); assert.equal(st.vragen, n + 2); assert.deepEqual(prijsStand(svc).mis, []);
});

test("de routes: overzicht zonder geheimen, een plek openen, en hoe vaak", async (t) => {
  const { st, svc, inst } = proef(t), app = Fastify(); t.after(() => void app.close()); prijzenRoutes(app, () => svc);
  const doe = async (method: "GET" | "PUT" | "POST", naar = "", payload?: object) => { const r = await app.inject({ method, url: `/api/cluster/prijzen${naar}`, ...(payload ? { payload } : {}) }); assert.ok(!r.body.includes("geheim")); return { status: r.statusCode, d: r.json() }; };
  assert.equal((await doe("GET", "/proef/a")).status, 404); assert.equal((await doe("GET")).d.nagekeken, null);
  const d = (await doe("POST", "/nu")).d, a = d.aanbieders[0];
  assert.deepEqual([d.uren, a.naam, a.fout, a.servers, a.plekken.map((p: any) => [p.id, p.aantal, p.vanaf])], [24, "Proef", null, [{ plek: "Aa 1", size: "s", bedrag: 5.6 }], [["a", 2, 5.6], ["b", 2, 5.6]]]);
  const n = st.vragen; await doe("POST", "/nu"); assert.equal(st.vragen, n, "hooguit eens per minuut");
  assert.deepEqual((await doe("GET", "/proef/a")).d.formaten, [{ size: "s", cpus: 1, ram: 2, schijf: null, bedrag: 5.6 }, { size: "m", cpus: 2, ram: 4, schijf: null, bedrag: 9.6 }]);
  assert.equal((await doe("PUT", "", { uren: 5 })).status, 400); assert.equal((await doe("PUT", "", { uren: 168 })).status, 200); assert.equal(inst.get("prijzen_uren"), "168");
  svc.cfg.providers.proef.api = "https://dienst"; assert.deepEqual((await doe("GET")).d, { enabled: false, beheerd: true }); assert.equal((await doe("POST", "/nu")).status, 400);
});

/** De openbare prijslijst van Scaleway en die van Hetzner, zoals hun documentatie ze beschrijft. */
async function nep(t: { after: (f: () => void) => void }, antwoord: (url: URL, body: any) => unknown) {
  const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => { const r = antwoord(new URL(req.url!, "http://x"), b ? JSON.parse(b) : null) as { status?: number } | undefined; res.writeHead(r ? r.status ?? 200 : 404, { "content-type": "application/json" }); res.end(JSON.stringify(r ?? {})); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => void srv.close());
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

test("opslag: de prijs van nu uit de openbare lijst, per soort, en alleen als hij kan kloppen", async (t) => {
  let keer = 1;
  const p = (storage_class: string, nanos: number, unit = "gigabyte_hour") => ({ properties: { object_storage: { class: { storage_class } } }, price: { retail_price: { currency_code: "EUR", units: 0, nanos } }, unit_of_measure: { unit, size: 1 } });
  process.env.EIGEN_SCW_API = await nep(t, (u) => (u.pathname.endsWith("/products") && u.searchParams.get("product_types") === "object_storage" ? { products: [p("standard", 24000 * keer), p("glacier", 3500), p("onezone_ia", 90000000), { properties: { object_storage: { egress: {} } }, price: { retail_price: { currency_code: "EUR", units: 0, nanos: 10000000 } }, unit_of_measure: { unit: "gigabyte", size: 1 } }] } : undefined));
  t.after(() => { delete process.env.EIGEN_SCW_API; });
  const s = { name: "scaleway-nl-ams", purpose: "replica", region: "nl-ams", endpoint: "https://s3.nl-ams.scw.cloud" } as const, { svc } = proef(t);
  svc.cfg.providers = {}; svc.cfg.stores = [s]; svc.opslagMaten = [{ name: s.name, bytes: 5e9 }];
  await prijsRonde(svc, NU);
  const { ClusterService } = await import("../src/cluster/service.js"), gewoon = () => ClusterService.prototype.gewonePrijs.call(svc, s.name);
  assert.equal(gewoon()!.toFixed(5), "0.01752"); assert.equal(klasse(s, "archief")!.prijs!.toFixed(6), "0.002555");
  assert.equal(klasse(s, "zuinig")!.prijs, 0.012045, "een prijs die niet kan kloppen telt niet: de vaste geldt");
  keer = 2; await prijsRonde(svc, NU + 24 * UUR);
  assert.match(berichten()[0].tekst, /^100 GB gewone opslag in Amsterdam kost nu € 3,50 per maand\. Dat was € 1,75\.$/);
});

test("Hetzner: het vaste adres komt uit de prijslijst, zonder btw", async (t) => {
  process.env.EIGEN_HETZNER_API = await nep(t, (u) => (u.pathname === "/pricing" ? { pricing: { primary_ips: [{ type: "ipv6", prices: [] }, { type: "ipv4", prices: [{ location: "hel1", price_monthly: { net: "0.5000", gross: "0.6050" } }] }] } } : undefined));
  t.after(() => { delete process.env.EIGEN_HETZNER_API; });
  const s = getAdapter("hetzner")!.servers!;
  assert.deepEqual([await s.fetchBij!({ token: "t" }, "hel1"), await s.fetchBij!({ token: "t" }, "fsn1")], [0.5, null]);
});
