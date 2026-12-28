/**
 * De Dienst met een handvol klanten tegelijk, tegen aanbieders met de grenzen van de echte. Met honderden klanten, en met tijden erbij:
 * `node --import ./scripts/ts.mjs scripts/proef-klanten.ts`. Er gaat niets naar buiten.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { samen, slaap, veelKlanten } from "./helpers/veel-klanten.js";
import { cloudDns } from "./helpers/veel-klanten-dns.js";

test("veel klanten tegelijk bij één Dienst", { timeout: 120_000 }, async (t) => {
  const p = await veelKlanten({ tempo: 100 }), { a, db, mail } = p, N = 12;
  t.after(() => p.close());
  const tel = (sql: string) => db.prepare(sql).pluck().get() as number, tot = async (f: () => boolean, wat: string, max = 30_000) => { const s = Date.now(); while (!f()) { assert.ok(Date.now() - s < max, wat); await slaap(20); } };
  const actief = () => a.up.st.mollie.subscriptions.filter((s) => s.status === "active").length;
  await p.doe("lussen");
  const klanten = Array.from({ length: N }, (_, i) => p.klant(i, i % 2 ? "compleet" : "klein"));

  await t.test("zit een aanbieder vol, dan wacht een betaalde bestelling en hoort de beheerder het één keer", async () => {
    a.st.vol.add("scw");
    await samen(klanten, N, async (k) => { assert.equal((await p.bestel(k)).status, 200); await p.betaal(k); });
    await tot(() => mail.st.mails.some((m) => /Grens bereikt bij Scaleway/.test(m.onderwerp)), "geen mail over de grens");
    await slaap(500);
    assert.equal(tel("SELECT COUNT(*) FROM orders WHERE status = 'failed'"), 0);
    const s = await p.vraag("GET", `/v1/orders/${klanten[0].order}`, undefined, { authorization: klanten[0].token });
    assert.match(JSON.stringify(s.json), /We maken eerst ruimte voor je cloud/);
    assert.equal(mail.st.mails.filter((m) => m.aan === "beheer@dienst.test").length, 1);
    a.st.vol.clear(); db.prepare("UPDATE orders SET next_attempt_at = 0").run();
    await tot(() => tel("SELECT COUNT(*) FROM orders WHERE status = 'ready'") === N, "niet iedereen klaar");
    await samen(klanten, N, (k) => p.pakket(k));
  });

  await t.test("Mollie meldt dezelfde betaling drie keer tegelijk: één abonnement per klant", async () => {
    const betalingen = [...a.up.st.mollie.payments.values()];
    await samen(betalingen.flatMap((b) => [b, b, b]), 50, (b) => p.vraag("POST", "/v1/mollie/webhook", `id=${b.id}`)); await p.doe("klaar");
    assert.equal(actief(), N);
  });

  await t.test("DNS die al goed staat, gaat niet nog eens naar deSEC; wat verandert wel", async () => {
    a.st.grenzen = false; const nu = Date.now(), oud = klanten.map((k) => cloudDns(p.url, k, true)), nieuw = klanten.map((k) => cloudDns(p.url, k));
    await samen(oud, N, (c) => c.ronde(nu)); a.opnieuw();
    await samen(oud, N, (c) => c.ronde(nu)); await samen(nieuw, N, (c) => c.ronde(nu)); // ook een cloud die net is bijgewerkt en alles opnieuw stuurt
    assert.equal(a.st.geteld.desec ?? 0, 0); assert.equal([...oud, ...nieuw].reduce((n, c) => n + c.st.fouten, 0), 0);
    const [k] = klanten, zet = (records: string[], vers = false) => p.vraag("PUT", `/v1/desec/domains/${k.domein}/rrsets/`, [{ subname: "cloud", type: "A", ttl: 300, records }], { authorization: k.sleutel, ...(vers ? { "x-eigen-vers": "1" } : {}) });
    assert.equal((await zet(["192.0.2.99"])).status, 200); assert.equal((await zet(["192.0.2.99"])).status, 204, "staat er al"); assert.equal(a.st.geteld.desec, 1);
    assert.deepEqual(a.up.st.desec.zones.get(k.domein)!.rrsets.get("cloud/A")!.records, ["192.0.2.99"]);
    await zet(["192.0.2.99"], true); assert.equal(a.st.geteld.desec, 2, "de knop zet het echt opnieuw");
    for (let i = 0; i < 130; i++) await zet([`192.0.2.${i}`]);
    const r = await zet(["198.51.100.1"]); assert.equal(r.status, 429, "één cloud maakt de vragen van de rest niet op"); assert.ok(a.st.geteld.desec <= 101);
  });

  await t.test("de bewaker bekijkt alle klanten met een paar vragen", async () => {
    a.opnieuw(); await p.doe("bewaker"); const n = Object.values(a.st.geteld).reduce((x, y) => x + y, 0);
    assert.ok(n > 0 && n < N, `${n} vragen`);
  });

  await t.test("deSEC antwoordt niet: wie een kapotte cloud heeft, hoort dat gewoon", async () => {
    a.st.hangt.add("desec");
    for (const k of klanten.slice(0, 3)) { db.prepare("UPDATE orders SET status = 'provisioning', next_attempt_at = 0 WHERE id = ?").run(k.order); db.prepare("UPDATE steps SET state = 'wait' WHERE order_id = ? AND id = 'dns-token'").run(k.order); }
    await slaap(400);
    await p.meld(klanten[5], { gezond: false }); db.prepare("UPDATE health SET unhealthy_since = ? WHERE order_id = ?").run(Date.now() - 86400_000, klanten[5].order);
    await tot(() => tel("SELECT COUNT(*) FROM health WHERE flagged_at IS NOT NULL") === 1, "geen bericht over de kapotte cloud", 5000);
    db.prepare("UPDATE orders SET status = 'ready'").run();
  });

  await t.test("opzeggen: geen enkel abonnement loopt door", async () => {
    await samen(klanten, N, async (k) => assert.equal((await p.vraag("POST", `/v1/orders/${k.order}/cancel`, {}, { authorization: k.token })).status, 200));
    assert.equal(actief(), 0);
  });
});
