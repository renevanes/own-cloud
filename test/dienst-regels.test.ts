/** Regels en pakketten: van het beheer van de Dienst, via de gezondheidsmelding, naar de cloud van de klant. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proefDienst } from "./helpers/dienst.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-regels-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "regel.test"; process.env.MAIL_FROM = "owner@regel.test";
const { buildApp } = await import("../src/server.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { beleidVan, geldt, registreerInstelling } = await import("../src/beleid/index.js");
const { kent, pasToe } = await import("../src/beleid/dienst.js");
const { onderdeelAan, registreerOnderdeel } = await import("../src/gebruik/index.js");
const { uitPakket } = await import("../src/opslag/vanzelf.js");
const { ClusterService } = await import("../src/cluster/service.js");
const { catalogus } = await import("../src/broker/regels/kern.js");
let app: Awaited<ReturnType<typeof buildApp>>, d: Awaited<ReturnType<typeof proefDienst>>, klant: ReturnType<typeof d.klant>, beheer: string, support: string;

registreerInstelling({ id: "proef-duur", naam: "Proefduur", uitleg: "Hoe lang.", soort: "getal", standaard: 5 });
registreerInstelling({ id: "proef-kleur", naam: "Proefkleur", uitleg: "", soort: "keuze", standaard: "rood", keuzes: [["rood", "Rood"], ["blauw", "Blauw"]] });
registreerOnderdeel({ id: "proefuren", naam: "Uren schrijven", uitleg: "Per klant.", voor: ["zelfstandige"] });

/** Precies wat de leider elk kwartier doet, zonder een heel cluster. */
const melding = () => (ClusterService.prototype as any).reportToDienst.call({ dienst: (ClusterService.prototype as any).dienst, getSetting: (k: string) => getSetting(k), nodes: () => [], recoveryInfo: () => null }, []) as Promise<void>;
const regel = (b: unknown, auth = beheer) => d.api("PUT", "/v1/admin/regels", b, auth);

before(async () => {
  app = await buildApp(); d = await proefDienst(); klant = d.klant("bakker"); beheer = d.medewerker("beheer", "Bea").auth; support = d.medewerker("support", "Sam").auth;
  setSetting("dienst_report", JSON.stringify({ url: d.url, orderId: klant.order, token: klant.cloud.slice(6) })); setSetting("soort_gebruik", "zelfstandige");
});
after(async () => { await d.stop(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
/** Een melding per minuut is genoeg voor de Dienst; in de test tellen we niet mee. */
const meld = async () => { const r = await d.api("POST", `/v1/orders/${klant.order}/health`, { healthy: true, kent: kent() }, klant.cloud); assert.equal(r.status, 200, r.text); pasToe(r.json); return r.json; };

test("de cloud vertelt wat hij kent, en krijgt de regels terug", async () => {
  assert.equal((await d.api("GET", "/v1/admin/regels", undefined, support)).status, 403); assert.equal((await regel({ groep: "", id: "meekijken", stand: "verplicht", waarde: false })).status, 400, "nog geen cloud die dit kent");
  await melding();
  const r = await d.ok("GET", "/v1/admin/regels", undefined, beheer); assert.ok(r.instellingen.some((i: any) => i.id === "meekijken" && i.naam === "Laten meekijken")); assert.ok(r.onderdelen.some((o: any) => o.id === "proefuren")); assert.doesNotMatch(JSON.stringify(kent()), /owner@/);
  assert.deepEqual(beleidVan("dienst"), {}); assert.equal(onderdeelAan("proefuren"), true);
  assert.equal((await regel({ groep: "", id: "proef-kleur", stand: "voor", waarde: "groen" })).status, 400); assert.equal((await regel({ groep: "", id: "proef-duur", stand: "voor", waarde: "5" })).status, 400); assert.equal((await regel({ groep: "", id: "proef-duur", stand: "streng", waarde: 5 })).status, 400); assert.equal((await regel({ groep: "weg", id: "proef-duur", stand: "voor", waarde: 5 })).status, 404);
  assert.equal((await regel({ groep: "", id: "meekijken", stand: "verplicht", waarde: false })).status, 200); assert.equal((await regel({ groep: "", id: "proef-kleur", stand: "voor", waarde: "blauw" })).status, 200);
  const voor = await d.ok("GET", `/v1/admin/clouds/${klant.order}/regels`, undefined, support); assert.equal(voor.doorgevoerd, false); assert.deepEqual(voor.instellingen.map((i: any) => [i.naam, i.stand, i.waarde]), [["Laten meekijken", "verplicht", false], ["Proefkleur", "voor", "Blauw"]]);
  await meld(); assert.deepEqual([geldt("meekijken", 1).waarde, geldt("meekijken", 1).laag], [false, "dienst"]); assert.equal(geldt("proef-kleur", 1).waarde, "blauw");
  await meld(); assert.equal((await d.ok("GET", `/v1/admin/clouds/${klant.order}/regels`, undefined, support)).doorgevoerd, true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM cloud_log WHERE soort='dienst-regels'").pluck().get(), 1, "alleen als er iets verandert");
});

test("een klantgroep gaat voor, en zonder groep geldt weer wat voor iedereen is", async () => {
  const { id } = await d.ok("POST", "/v1/admin/klantgroepen", { naam: "Scholen" }, beheer); await d.ok("POST", "/v1/admin/clouds/groep", { groepId: id, orderIds: [klant.order] }, beheer);
  assert.equal((await regel({ groep: id, id: "meekijken", stand: "voor", waarde: true })).status, 200); await meld(); assert.equal(geldt("meekijken", 1).waarde, true); assert.equal(geldt("proef-kleur", 1).waarde, "blauw", "de rest blijft");
  await d.ok("DELETE", `/v1/admin/klantgroepen/${id}`, undefined, beheer); await meld(); assert.equal(geldt("meekijken", 1).waarde, false); assert.equal(d.db.prepare("SELECT COUNT(*) FROM klant_regels WHERE groep_id=?").pluck().get(id), 0);
  assert.equal((await regel({ groep: "", id: "meekijken", stand: "vrij" })).status, 200); await meld(); assert.equal(geldt("meekijken", 1).laag, "standaard");
});

test("een onderdeel dat niet bij de bundel hoort staat uit, en de klant ziet dat vooraf", async () => {
  assert.equal((await d.api("PUT", "/v1/admin/regels/bundels/compleet", { zonder: ["bestaat-niet"] }, beheer)).status, 400); assert.equal((await d.api("PUT", "/v1/admin/regels/bundels/geen", { zonder: [] }, beheer)).status, 404);
  await d.ok("PUT", "/v1/admin/regels/bundels/compleet", { zonder: ["proefuren"] }, beheer); await meld(); assert.equal(onderdeelAan("proefuren"), false);
  const info = await d.ok("GET", "/v1/info"); assert.deepEqual(info.bundles.find((b: any) => b.id === "compleet").nietErbij, ["Uren schrijven"]); assert.ok(info.bundles.some((b: any) => b.id !== "compleet" && !b.nietErbij.length));
  await d.ok("PUT", "/v1/admin/regels/bundels/compleet", { zonder: [] }, beheer); await meld(); assert.equal(onderdeelAan("proefuren"), true);
});

test("vanzelf ruimte maken zet de aanbieder per pakket uit; zonder zijn keuze mag het", async () => {
  await meld(); assert.equal(uitPakket({ getSetting }), false); assert.ok((await d.ok("GET", "/v1/admin/regels", undefined, beheer)).onderdelen.some((o: any) => o.id === "zelf-ruimte" && o.naam === "Vanzelf ruimte maken"));
  await d.ok("PUT", "/v1/admin/regels/bundels/ruim", { zonder: ["zelf-ruimte"] }, beheer); await meld(); assert.equal(uitPakket({ getSetting }), false, "een ander pakket");
  await d.ok("PUT", "/v1/admin/regels/bundels/compleet", { zonder: ["zelf-ruimte"] }, beheer); await meld(); assert.equal(uitPakket({ getSetting }), true);
  for (const b of ["ruim", "compleet"]) await d.ok("PUT", `/v1/admin/regels/bundels/${b}`, { zonder: [] }, beheer); await meld(); assert.equal(uitPakket({ getSetting }), false);
});

test("vreemde antwoorden, een oudere Dienst en geen aanbieder meer", async () => {
  await regel({ groep: "", id: "proef-kleur", stand: "verplicht", waarde: "blauw" }); await meld(); const was = beleidVan("dienst"); assert.equal(was["proef-kleur"].waarde, "blauw");
  for (const x of [null, "x", {}, { ok: true, next: 300 }, { regels: null }, { regels: { instellingen: {} } }]) assert.equal(pasToe(x), false); assert.deepEqual(beleidVan("dienst"), was, "een oudere Dienst stuurt niets mee");
  pasToe({ regels: { stand: "a", instellingen: { "proef-kleur": { stand: "verplicht", waarde: "paars" }, nieuw: { stand: "voor", waarde: 1 }, "proef-duur": { stand: "voor", waarde: 9 }, meekijken: "ja" }, onderdelen: { proefuren: "nee", "__proto__": false, Raar: false } } });
  assert.equal(geldt("proef-kleur", 1).waarde, "blauw", "een onbekende waarde verandert niets"); assert.equal(geldt("proef-duur", 1).waarde, 9); assert.equal(geldt("meekijken", 1).laag, "standaard"); assert.equal(onderdeelAan("proefuren"), true); assert.equal(getSetting("onderdelen_dienst"), "{}");
  setSetting("dienst_report", ""); await melding(); assert.deepEqual(beleidVan("dienst"), {}); assert.equal(geldt("proef-kleur", 1).waarde, "rood");
});

test("één cloud bepaalt niet hoe een instelling voor de rest heet", async () => {
  const nep = { instellingen: [{ id: "meekijken", naam: "<img src=x>", uitleg: "", soort: "aan", standaard: true }, { id: "../x", naam: "Fout", soort: "aan", standaard: true }, { id: "leeg", naam: "", soort: "aan", standaard: true }], onderdelen: "x" };
  const kwaad = d.klant("kwaad"), goed = d.klant("goed"); for (const [k, x] of [[goed, kent()], [kwaad, nep]] as const) assert.equal((await d.api("POST", `/v1/orders/${k.order}/health`, { healthy: true, kent: x }, k.cloud)).status, 200);
  const c = catalogus(d.ctx); assert.equal(c.instellingen.find((i) => i.id === "meekijken")!.naam, "Laten meekijken"); assert.ok(!c.instellingen.some((i) => i.naam === "Fout" || i.id === "leeg"));
  assert.equal((await d.api("POST", `/v1/orders/${goed.order}/health`, { healthy: true }, goed.cloud)).json.ok, true, "een oudere cloud stuurt niets mee");
});
