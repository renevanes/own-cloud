/** Een klant komt alleen bij de DNS en de domeinen die van hemzelf zijn, ook al staat alles van de Dienst in één account. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fakeUpstream } from "./helpers/broker-fakes.js";
import { proefDienst } from "./helpers/dienst.js";
import { getOrder, orderState, patchState } from "../src/broker/db.js";
import { provisionOrder } from "../src/broker/provision.js";
import { zoekEigenDomein } from "../src/broker/eigendom.js";

let up: ReturnType<typeof fakeUpstream>, d: Awaited<ReturnType<typeof proefDienst>>;
const zones = () => up.st.desec.zones;
const zone = (name: string) => zones().set(name, { name, account: "dienst", keys: [], rrsets: new Map() } as never);
/** Een klant met een bestelling voor dit domein, in de stand die de proef nodig heeft. */
function klant(naam: string, domein: string, o: { mode?: string; status?: string; state?: object; betaald?: boolean } = {}) {
  const k = d.klant(naam, { status: o.status });
  d.db.prepare("UPDATE orders SET domain = ?, domain_mode = ?, state = ?, paid_at = ? WHERE id = ?").run(domein, o.mode ?? "own", JSON.stringify(o.state ?? {}), o.betaald === false ? null : Date.now(), k.order);
  return k;
}
const bestel = (auth: string, name: string) => d.api("POST", "/v1/orders", { bundle: d.ctx.cfg.bundles[0].id, domain: { mode: "own", name }, acceptTerms: true }, auth);

before(async () => {
  up = fakeUpstream();
  const U = `http://127.0.0.1:${await up.listening}`;
  d = await proefDienst({
    MOLLIE_API_KEY: "test_mollie", MOLLIE_API_URL: `${U}/mollie`, OPENPROVIDER_USERNAME: "rene", OPENPROVIDER_PASSWORD: "op-geheim", OPENPROVIDER_URL: `${U}/op`,
    DESEC_TOKEN: "desec-dienst", DESEC_URL: `${U}/desec`, SCW_SECRET_KEY: "scw-org-geheim", SCW_ORGANIZATION_ID: "org-1", SCW_API_URL: `${U}/scw`,
  });
});
after(async () => { await d.stop(); await up.close(); });

test("bestellen kan niet voor een naam die de Dienst zelf of een ander gebruikt, ook niet voor een stukje ervan", async () => {
  zone("dienst.test"); zone("anna.test");
  const bob = klant("bob", "bob.test"), anna = klant("anna", "anna.test", { status: "cancelled", state: { zone: true } });
  for (const naam of ["dienst.test", "cloud.dienst.test", "a.b.dienst.test", "anna.test"]) {
    const r = await bestel(bob.auth, naam);
    assert.equal(r.status, 409, `${naam}: ${r.text}`); assert.match(r.json.error, /al in gebruik/);
  }
  assert.equal((await bestel(bob.auth, "nieuw-van-bob.test")).status, 200);
  assert.equal((await bestel(anna.auth, "anna.test")).status, 200, "wie opzegde, mag met zijn eigen domein terugkomen");
});

test("wie eerder bestelde maar later betaalt, krijgt de zone van een ander niet", async () => {
  const laat = klant("laat", "druk.test", { status: "paid" }), eerst = klant("eerst", "druk.test", { status: "ready", state: { zone: true } });
  zone("druk.test");
  assert.equal(await provisionOrder(d.ctx, laat.order), "failed");
  const o = getOrder(d.db, laat.order)!;
  assert.match(o.error!, /al in gebruik/); assert.equal(orderState(o).zone, undefined); assert.equal(orderState(o).zoneBegonnen, undefined);
  assert.equal(getOrder(d.db, eerst.order)!.status, "ready"); assert.ok(zones().has("druk.test"));
});

test("een onderbroken aanmaak gaat gewoon verder", async () => {
  const k = klant("door", "door.test", { status: "paid", state: { zoneBegonnen: true } });
  zone("door.test");
  assert.equal(await provisionOrder(d.ctx, k.order), "ready"); assert.equal(orderState(getOrder(d.db, k.order)!).zone, true);
});

test("een bestelling die nooit betaald is, geeft niets vrij en geen verhuiscode", async () => {
  zone("doel.test"); up.st.op.domains.push({ id: 77, domain: { name: "doel", extension: "test" }, status: "ACT" });
  for (const mode of ["own", "transfer"]) for (const status of ["awaiting_payment", "ready", "failed"]) {
    const k = klant(`z-${mode}-${status}`, "doel.test", { mode, status, betaald: status === "ready" });
    if (status !== "ready") assert.equal((await d.api("POST", `/v1/orders/${k.order}/cancel`, {}, k.auth)).status, 200);
    assert.equal((await d.api("POST", `/v1/orders/${k.order}/dns-vrijgeven`, { overstap: true }, k.auth)).status, 409, `${mode} ${status}`);
    assert.equal((await d.api("GET", `/v1/orders/${k.order}/authcode`, undefined, k.auth)).status, 409, `${mode} ${status}`);
    assert.equal(await zoekEigenDomein(d.ctx, getOrder(d.db, k.order)!), null);
  }
  assert.ok(zones().has("doel.test")); assert.equal(up.st.op.domains.find((x) => x.id === 77)!.authCode, undefined);
});

test("een domein dat al in ons account staat, wordt niet van een ander door het te 'verhuizen'", async () => {
  up.st.op.domains.push({ id: 78, domain: { name: "weg", extension: "test" }, status: "ACT" });
  const k = klant("dief", "weg.test", { mode: "transfer", status: "paid" });
  assert.equal(await provisionOrder(d.ctx, k.order), "failed");
  assert.equal(orderState(getOrder(d.db, k.order)!).opDomainId, undefined);
});

test("na het vrijgeven werkt de oude toegang niet meer bij de zone van de nieuwe klant", async () => {
  zone("wissel.test");
  const oud = klant("oud", "wissel.test", { status: "cancelled", state: { zone: true } });
  const lees = (k: { cloud: string }) => d.api("GET", "/v1/desec/domains/wissel.test/rrsets/", undefined, k.cloud), vrij = () => d.api("POST", `/v1/orders/${oud.order}/dns-vrijgeven`, {}, oud.auth);
  assert.equal((await lees(oud)).status, 200);
  const r = await vrij(); assert.equal(r.status, 200, r.text); assert.ok(!zones().has("wissel.test"));
  zone("wissel.test"); const nieuw = klant("nieuw", "wissel.test", { state: { zone: true } });
  assert.equal((await lees(oud)).status, 403); assert.equal((await lees(nieuw)).status, 200);
  await vrij(); assert.ok(zones().has("wissel.test"), "nog eens vrijgeven raakt de nieuwe klant niet");
  patchState(d.db, oud.order, { zone: true }); assert.equal((await vrij()).status, 200); assert.ok(zones().has("wissel.test"));
});
