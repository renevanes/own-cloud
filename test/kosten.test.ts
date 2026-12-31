/** Kosten en budgetten in de app (src/kosten.ts): verdelen, rechten, waarschuwingen en de maanden. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-kosten-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "kosten.test";
process.env.MAIL_FROM = "owner@kosten.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const k = await import("../src/kosten.js");
const { isMailNoticeDue } = await import("../src/health.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = (o: Partial<ReturnType<typeof basis>> = {}) => ({ ...basis(), ...o });
const basis = () => ({ providers: [{ id: "upcloud", name: "UpCloud", servers: 13 as number | null, storage: 5, bytes: 3e9, total: 18, source: "geschat" as const, spent: 4.5 as number | null, balance: 30 as number | null }], total: 18, complete: true, sleeping: false, at: 1 });
const berichten = (userId: number) => (db.prepare("SELECT titel FROM meldingen WHERE user_id = ? ORDER BY id").pluck().all(userId) as string[]);
const DEC = Date.UTC(2026, 11, 23, 12), JAN = Date.UTC(2027, 0, 1, 0, 5);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
});
beforeEach(() => { db.exec("DELETE FROM settings WHERE key LIKE 'cost_%' OR key = 'budget_month'; DELETE FROM files; DELETE FROM meldingen;"); k.vergeetBewaard(); k.kostenBron.stand = async () => stand(); delete k.kostenBron.verbruik; delete k.kostenBron.vooruit; delete k.kostenBron.dagen; delete k.kostenBron.goedkoper; });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("verdelen: servers gelijk, opslag naar wat ieder bewaart, samen het totaal", () => {
  assert.deepEqual([...k.verdeel(14, 5, [{ id: 1, bytes: 90 }, { id: 2, bytes: 10 }])], [[1, { vast: 7, opslag: 4.5, totaal: 11.5 }], [2, { vast: 7, opslag: 0.5, totaal: 7.5 }]]);
  assert.deepEqual([...k.verdeel(0, 5, [{ id: 1, bytes: 0 }, { id: 2, bytes: 0 }])].map(([, d]) => d.totaal), [2.5, 2.5], "nog niets bewaard: gelijk");
});

test("niveau en tegoed", () => {
  assert.deepEqual([[5, null], [19.99, 25], [20, 25], [25, 25], [25.01, 25]].map(([b, x]) => k.niveau(b as number, x)), ["geen", "ok", "bijna", "bijna", "over"]);
  assert.deepEqual([{ balance: 30, total: 18 }, { balance: -2, total: 18 }, { balance: null, total: 18 }, { balance: 30, total: 0 }].map(k.dagenTegoed), [50, 0, null, null]);
});

test("de eigenaar ziet alles, met vaste kosten en budget; verkeerde invoer wordt geweigerd", async () => {
  ok(await call("PUT", "/api/kosten", { budget: 25.5, posten: [{ naam: " Domein ", bedrag: 12, per: "jaar" }, { naam: "Extra", bedrag: 1.5, per: "maand" }] }));
  const o = ok(await call("GET", "/api/kosten"));
  assert.deepEqual([o.bedrag, o.gaatKosten, o.alGebruikt, o.vast, o.verbruikt, o.budget, o.niveau, o.compleet, o.leidt], [20.5, 20.5, 7, 2.5, 4.5, 25.5, "bijna", true, false]);
  assert.equal(o.onbekend.some((x: { doen: string }) => x.doen.includes("facturen")), true);
  assert.deepEqual(o.posten.map((p: any) => p.naam), ["Domein", "Extra"]);
  assert.deepEqual([o.aanbieders[0].tegoed, o.aanbieders[0].dagen], [30, 50]);
  assert.equal(Math.round(o.gebruikers.reduce((a: number, u: any) => a + u.totaal, 0) * 100) / 100, 20.5);
  for (const body of [{ budget: -1 }, { budget: "veel" }, { posten: [{ naam: "x", bedrag: 0, per: "jaar" }] }, { posten: [{ naam: "x", bedrag: 1, per: "week" }] }]) ok(await call("PUT", "/api/kosten", body), 400);
  ok(await call("PUT", "/api/kosten", { budget: null }));
  assert.equal(ok(await call("GET", "/api/kosten")).budget, null);
  // Al meer verbruikt dan een hele maand hoort te kosten: dat telt.
  k.kostenBron.stand = async () => stand({ providers: [{ ...basis().providers[0], spent: 40 }] });
  const hoger = ok(await call("GET", "/api/kosten"));
  assert.equal(hoger.bedrag, 42.5); assert.equal(hoger.leidt, true);
});

test("btw: bij alles van aanbieders, niet bij vaste kosten en tegoed; bewaren gebeurt zonder", async () => {
  const p = { ...basis().providers[0], verkeer: 2, tijdelijk: 0.1, total: 20.1 }, s = { ...basis(), providers: [p], total: 20.1 }; k.kostenBron.stand = async () => s;
  ok(await call("PUT", "/api/kosten", { btw: 21, budget: 30, posten: [{ naam: "Domein", bedrag: 2, per: "maand" }] })); await k.kostenRonde(s, DEC);
  const o = ok(await call("GET", "/api/kosten")), a = o.aanbieders[0];
  assert.deepEqual([o.btw, o.bedrag, o.vast, o.verbruikt, o.niveau], [21, 26.32, 2, 5.45, "bijna"]); assert.deepEqual([a.servers, a.opslag, a.verkeer, a.tijdelijk, a.bedrag, a.tegoed, a.dagen], [15.73, 6.05, 2.42, 0.12, 24.32, 30, 44]);
  assert.deepEqual(JSON.parse(getSetting("cost_history")!)["2026-12"].total, 22.1); assert.equal(o.maanden[0].bedrag, 26.32);
  ok(await call("PUT", "/api/kosten", { btw: 40 }), 400); ok(await call("PUT", "/api/kosten", { btw: null }));
  const z = ok(await call("GET", "/api/kosten")); assert.deepEqual([z.btw, z.bedrag, z.maanden[0].bedrag], [null, 22.1, 22.1], "ook een oude maand rekent mee met wat je nu kiest");
});

test("je grens: de cloud stelt een bedrag voor, en alleen de eigenaar bevestigt", async () => {
  const g = async () => ok(await call("GET", "/api/kosten")).grens;
  const leeg = await g(); assert.deepEqual([leeg.bedrag, leeg.bevestigd, leeg.bekend, leeg.jij], [null, false, true, true]); assert.ok(leeg.voorstel >= 28);
  assert.equal(getSetting("cost_budget"), undefined, "een voorstel wordt nergens ingevuld");
  ok(await call("PUT", "/api/kosten", { budget: 40 })); assert.deepEqual([(await g()).bedrag, (await g()).bevestigd], [40, false], "een bedrag zonder ja");
  ok(await call("PUT", "/api/kosten", { budget: 40, bevestig: true })); assert.equal((await g()).bevestigd, true);
  ok(await call("PUT", "/api/kosten", { posten: [] })); assert.equal((await g()).bevestigd, true, "iets anders opslaan verandert de grens niet");
  k.kostenBron.stand = async () => null; const zonder = await g(); assert.deepEqual([zonder.voorstel, zonder.bekend], [null, false], "zonder prijzen geen voorstel");
});

test("wie de kosten beheert vult een bedrag in, maar bevestigt het niet", async () => {
  ok(await call("PUT", `/api/rechten/van/${sanneId}`, { rol: "betaler" }));
  try {
    ok(await call("PUT", "/api/kosten", { budget: 45, bevestig: true }, sanne)); const g = ok(await call("GET", "/api/kosten", undefined, sanne)).grens;
    assert.deepEqual([g.bedrag, g.bevestigd, g.jij], [45, false, false]); assert.equal(ok(await call("GET", "/api/kosten")).grens.bevestigd, false);
  } finally { ok(await call("PUT", `/api/rechten/van/${sanneId}`, { rol: "lid" })); }
});

test("het budget van de beheerconsole geldt tot je er in de app een kiest", () => {
  const zet = (key: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)").run(key, v);
  zet("budget_month", "20"); assert.equal(k.totaalBudget(), 20);
  zet("cost_budget", "30"); assert.equal(k.totaalBudget(), 30);
  zet("cost_budget", ""); assert.equal(k.totaalBudget(), null, "in de app weggehaald");
});

test("een gebruiker ziet alleen zijn eigen deel, en alleen als de eigenaar dat wil", async () => {
  assert.deepEqual(ok(await call("GET", "/api/kosten", undefined, sanne)), { eigenaar: false, zichtbaar: false });
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.costs, false);
  ok(await call("PUT", "/api/kosten", { budget: 99 }, sanne), 403);
  ok(await call("PUT", `/api/kosten/gebruikers/${sanneId}`, { budget: 99 }, sanne), 403);
  ok(await call("PUT", "/api/kosten", { gebruikersZien: true })); ok(await call("PUT", `/api/kosten/gebruikers/${sanneId}`, { budget: 10 }));
  ok(await call("PUT", "/api/kosten/gebruikers/999", { budget: 10 }), 404);
  const o = ok(await call("GET", "/api/kosten", undefined, sanne));
  assert.deepEqual(Object.keys(o).sort(), ["bedrag", "budget", "bytes", "compleet", "eigenaar", "maand", "maanden", "niveau", "opslag", "vast", "zichtbaar"]);
  assert.deepEqual([o.bedrag, o.budget, o.niveau], [9, 10, "bijna"]);
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.costs, true);
  ok(await app.inject({ method: "GET", url: "/api/kosten" }), 401);
});

test("waarschuwen: bij 80%, daarna één keer erboven, en de volgende maand opnieuw", async () => {
  ok(await call("PUT", "/api/kosten", { budget: 20 }));
  await k.kostenRonde(stand(), DEC); await k.kostenRonde(stand(), DEC);
  assert.deepEqual(berichten(1), ["Je bent bijna bij je grens"]);
  ok(await call("PUT", "/api/kosten", { budget: 15 }));
  await k.kostenRonde(stand(), DEC); await k.kostenRonde(stand(), DEC);
  assert.deepEqual(berichten(1), ["Je bent bijna bij je grens", "Je cloud komt boven je grens"]);
  await k.kostenRonde(stand(), JAN);
  assert.equal(berichten(1).length, 3);
  assert.deepEqual(berichten(sanneId), []);
});

test("waarschuwen over een gebruiker: de eigenaar altijd, de gebruiker alleen als die het mag zien", async () => {
  ok(await call("PUT", `/api/kosten/gebruikers/${sanneId}`, { budget: 5 }));
  await k.kostenRonde(stand(), DEC);
  assert.deepEqual([berichten(1), berichten(sanneId)], [["Sanne komt boven het budget"], []]);
  ok(await call("PUT", "/api/kosten", { gebruikersZien: true }));
  await k.kostenRonde(stand(), DEC);
  assert.deepEqual([berichten(1).length, berichten(sanneId)], [1, ["Je komt boven je budget"]]);
});

test("tegoed bijna op: twee keer waarschuwen, en in Gezondheid", async () => {
  const met = (balance: number) => stand({ providers: [{ ...basis().providers[0], balance }] });
  await k.kostenRonde(met(9), DEC); // genoeg voor 15 dagen
  assert.deepEqual(berichten(1), []);
  await k.kostenRonde(met(6), DEC); await k.kostenRonde(met(5.5), DEC); await k.kostenRonde(met(1), DEC);
  assert.deepEqual(berichten(1), ["Vul je tegoed bij UpCloud aan", "Vul je tegoed bij UpCloud aan"]);
  const c = (b: number) => k.kostenControles(k.overzicht(met(b))).map((x) => [x.id, x.status]);
  assert.deepEqual([c(30), c(6), c(1)], [[["credit.upcloud", "ok"]], [["credit.upcloud", "warn"]], [["credit.upcloud", "fail"]]]);
});

test("Gezondheid: bijna en boven je grens geven elk een eigen melding", () => {
  const zet = (v: string) => { db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('cost_budget',?)").run(v); return k.kostenControles(k.overzicht(stand())).filter((c) => c.id.startsWith("costs")); };
  assert.deepEqual(zet(""), []);
  const bijna = zet("20"), over = zet("15");
  assert.deepEqual(isMailNoticeDue({ costs: "ok" }, bijna).worse.map((c) => c.id), ["costs.near"]);
  assert.deepEqual(isMailNoticeDue({ costs: "ok", "costs.near": "warn" }, over).worse.map((c) => c.id), ["costs"]);
  assert.match(over[0].detail, /€ 18,00 per maand; je grens is € 15,00/);
});

test("per aanbieder: maanden van aanbieders en van je cloud zelf bij elkaar, met de vaste kosten, en een venster per aanbieder", async () => {
  ok(await call("PUT", "/api/kosten", { posten: [{ naam: "Domein", bedrag: 2, per: "maand" }] })); await k.kostenRonde(stand(), DEC);
  const rij = (maand: string, naam: string, bedrag: number, geschat = false) => ({ maand, naam, bedrag, geschat });
  k.kostenBron.maanden = () => [rij("2026-12", "Scaleway", 11), rij("2026-12", "Hetzner Cloud", 3.5, true), rij("2026-11", "UpCloud", 20.4)];
  k.kostenBron.rekening = (id) => (id === "upcloud" ? { naam: "UpCloud", tegoed: 30, gelezen: 1, uitleg: null, url: null, maanden: [{ maand: "2026-11", bedrag: 20.4, geschat: false, posten: [{ naam: "Servers", bedrag: 15.4 }] }] } : null);
  k.kostenBron.stand = async () => stand({ providers: [{ ...basis().providers[0], totNu: 4.5 }, { ...basis().providers[0], id: "hetzner", spent: null, balance: null, totNu: 1.25 } as never] });
  try {
    const o = ok(await call("GET", "/api/kosten"));
    assert.deepEqual(o.maanden, [{ maand: "2026-12", bedrag: 20, verbruikt: 16.5, van: ["Scaleway"], geschat: ["Hetzner Cloud"] }, { maand: "2026-11", bedrag: null, verbruikt: 20.4, van: ["UpCloud"], geschat: [] }]);
    assert.deepEqual([o.verbruikt, o.totNu, o.totNuGeschat], [4.5, 5.75, true]);
    assert.equal(ok(await call("GET", "/api/kosten/aanbieders/upcloud")).maanden[0].posten[0].bedrag, 15.4);
    ok(await call("GET", "/api/kosten/aanbieders/onbekend"), 404); ok(await call("GET", "/api/kosten/aanbieders/upcloud", undefined, sanne), 403);
  } finally { delete k.kostenBron.maanden; delete k.kostenBron.rekening; }
});

test("vooruit: einde van deze maand, volgende maand van en tot, en de dagen van één plek", async () => {
  k.kostenBron.vooruit = () => ({ dagen: 20, dagNu: 0.5, groeiMaand: 2, stijgt: 1 });
  k.kostenBron.dagen = (soort, id) => (soort === "server" && id === "a" ? [{ dag: "2026-12-30", bedrag: 0.2, maand: 6 }] : []);
  k.kostenBron.stand = async () => stand({ providers: [{ ...basis().providers[0], tijdelijk: 0.5, totNu: 4.5 }] });
  const o = ok(await call("GET", "/api/kosten"));
  assert.deepEqual([o.gaatKosten, o.alGebruikt, o.vooruitTekst], [18, 4.5, null]);
  assert.ok(o.eindeMaand >= o.alGebruikt);
  assert.deepEqual([o.volgendeVan, o.volgendeTot], [18.5, 20.5]);
  assert.deepEqual(ok(await call("GET", "/api/kosten/dagen/server/a")).dagen, [{ dag: "2026-12-30", bedrag: 0.2, maand: 6 }]);
  ok(await call("GET", "/api/kosten/dagen/server/b"), 404);
  ok(await call("GET", "/api/kosten/dagen/server/a", undefined, sanne), 403);
  ok(await call("PUT", "/api/kosten", { btw: 21 }));
  assert.equal(ok(await call("GET", "/api/kosten/dagen/server/a")).dagen[0].bedrag, 0.24);
  k.kostenBron.vooruit = () => ({ dagen: 1, dagNu: 0.5, groeiMaand: null, stijgt: 0 });
  const kort = ok(await call("GET", "/api/kosten"));
  assert.equal(kort.volgendeVan, null); assert.match(kort.vooruitTekst, /te kort/);
  k.kostenBron.vooruit = () => ({ dagen: 5, dagNu: 0.5, groeiMaand: null, stijgt: 0 });
  const week = ok(await call("GET", "/api/kosten"));
  assert.equal(week.volgendeVan, null); assert.match(week.vooruitTekst, /twee weken/);
  assert.ok(week.eindeMaand >= week.alGebruikt);
});

test("goedkoper: alleen de beste van twee die elkaar uitsluiten telt, en minder veilig staat apart", async () => {
  k.kostenBron.goedkoper = async () => [
    { id: "profiel", naam: "Andere of kleinere servers", uitleg: "Advies", scheelt: 4, eenmalig: 2, groep: "servers", telt: true, naar: "#instellingen/profiel" },
    { id: "schijf", naam: "Een veel te grote schijf", uitleg: "Schijf", scheelt: 1.5, groep: "servers", telt: true, naar: "#instellingen/onderdelen" },
    { id: "oud", naam: "Oude versies korter bewaren", uitleg: "Weg is weg", scheelt: 0.5, telt: false, naar: "#instellingen/afspraken" },
  ];
  const o = ok(await call("GET", "/api/kosten"));
  assert.equal(o.gaatKosten, 18);
  assert.equal(o.goedkoperSamen, 4);
  assert.deepEqual(o.goedkoper.map((g: { id: string; telt: boolean; terug: number | null }) => [g.id, g.telt, g.terug]), [["profiel", true, 1], ["schijf", false, null], ["oud", false, null]]);
  ok(await call("PUT", "/api/kosten", { btw: 21 }));
  assert.equal(ok(await call("GET", "/api/kosten")).goedkoperSamen, 4.84);
});

test("de maanden: na afloop komt het echte verbruik erin, en verwijderen neemt het budget mee", async () => {
  await k.kostenRonde(stand(), DEC);
  k.kostenBron.verbruik = async (m) => (m === "2026-12" ? 7.89 : null);
  k.vergeetBewaard(); await k.kostenRonde(stand(), JAN);
  const m = ok(await call("GET", "/api/kosten")).maanden;
  assert.deepEqual(m, [{ maand: "2027-01", bedrag: 18, verbruikt: 4.5, van: [], geschat: [] }, { maand: "2026-12", bedrag: 18, verbruikt: 7.89, van: [], geschat: [] }]);
  ok(await call("PUT", `/api/kosten/gebruikers/${sanneId}`, { budget: 5 }));
  ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" }));
  assert.equal(getSetting(`cost_budget:${sanneId}`), undefined);
});
