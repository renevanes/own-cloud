/**
 * De hele klantreis, van bestellen tot opzeggen: de echte console tegen een echte Dienst, met nagebootste betalingen en aanbieders en een klok
 * die maanden vooruit kan. Er gaat niets naar buiten. Met een draaiende cloud erbij: klantreis-cloud.test.ts; de schermen: browser/klantreis.spec.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { todayNl } from "../src/broker/dag.js";
import { getOrder } from "../src/broker/db.js";
import { suspendOrder } from "../src/broker/ops.js";
import { klantConsole, klok, mollie, ZIN } from "./helpers/klantreis.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const KLANT = "klant@elders.test";

test("de klantreis van bestellen tot opzeggen", { timeout: 180_000 }, async (t) => {
  klok.aan(); klok.naar("2027-01-31");
  const w = await twoDiensten(), { A } = w, m = mollie(w), c = await klantConsole();
  t.after(async () => { await c.stop(); await w.close(); klok.uit(); });
  A.cfg.adminEmail = "beheer@a.test";
  /** De mails sinds de vorige keer, met hun onderwerp. */
  const mails = () => A.smtp.mails.splice(0).map((x) => `${x.to} | ${/Subject: (.*(?:\r?\n .*)*)/.exec(x.data)![1].replace(/\r?\n /g, "")}`);
  const op = async (dag: string) => { klok.naar(dag); await A.broker.runLoop(); await A.broker.idle(); await c.open(); };
  const stand = () => c.ok("GET", "/api/dienst/billing");
  const status = () => c.ok("GET", "/api/dienst/status");
  const inloggen = async (email = KLANT) => { await c.ok("POST", "/api/dienst/login", { email }); await c.ok("POST", "/api/dienst/verify", { code: await w.code(A, email) }); };
  const bestel = async (bundle: string) => (await c.ok("POST", "/api/dienst/order", { bundle, mode: "own", acceptTerms: true })).orderId as string;
  let id = "", maart = "";

  await t.test("bestellen, afbreken, iets anders kiezen en alsnog betalen", async () => {
    await c.ok("POST", "/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: KLANT, passphrase: ZIN });
    await c.ok("POST", "/api/key/later");
    await c.ok("POST", "/api/dienst/select", { url: A.PUBLIC });
    await inloggen();
    const eerste = await bestel("ruim");
    await m.rondAf(eerste, "canceled");
    const s = await status();
    assert.equal(s.status, "awaiting_payment");
    assert.deepEqual([s.steps[0].id, s.steps[0].state], ["payment", "fail"], "het scherm ziet dat de betaling niet lukte");

    // Bedacht: een ander pakket. De oude betaallink levert niets meer op; wie hem toch betaalt, krijgt zijn geld terug.
    const oudeLink = (await c.ok("POST", "/api/dienst/betalen")).checkoutUrl;
    assert.match(oudeLink, /^http/);
    await c.ok("POST", "/api/dienst/anders");
    assert.equal((await c.ok("GET", "/api/config")).dienst.orderId, null);
    id = await bestel("compleet");
    await m.rondAf(eerste);
    assert.equal(getOrder(A.broker.ctx.db, eerste)!.status, "cancelled");
    assert.deepEqual(m.terug(), [m.laatste(eerste).amount.value], "een betaling op een vervallen bestelling gaat helemaal terug");

    // Weer afgebroken: dezelfde bestelling opnieuw betalen, met één link tegelijk.
    await m.rondAf(id, "expired");
    const link = (await c.ok("POST", "/api/dienst/betalen")).checkoutUrl;
    assert.equal((await c.ok("POST", "/api/dienst/betalen")).checkoutUrl, link, "zolang de link werkt komt er geen tweede");
    await m.rondAf(id);
    await w.until("alles staat klaar", async () => (await status()).status === "ready");
    assert.match((await c.doe("POST", "/api/dienst/betalen")).json.error, /al betaald/);
    // De eerste link was toch nog te betalen: dat geld gaat terug, en de betaling die telt blijft staan, hoe vaak Mollie hem ook meldt.
    const verlopen = [...w.up.st.mollie.payments.values()].find((p) => p.metadata?.orderId === id && p.status === "expired")!, betaald = m.laatste(id);
    Object.assign(verlopen, { status: "paid", paidAt: new Date().toISOString() });
    for (const p of [verlopen, betaald, verlopen, betaald]) await m.webhook(p.id);
    assert.deepEqual(w.up.st.mollie.refunds.map((r) => r.paymentId), [m.laatste(eerste).id, verlopen.id]);
    assert.match((await c.doe("POST", "/api/dienst/anders")).json.error, /loopt al/);
    await c.ok("POST", "/api/dienst/apply");
    assert.equal((await c.ok("GET", "/api/config")).dienst.applied, true);
  });

  await t.test("zolang bestellen dicht is, kan een oude bestelling ook niet alsnog betaald worden", async () => {
    const ctx = A.broker.ctx, token = await w.login(A, "tweede@elders.test");
    const o = (await w.api(A, "POST", "/v1/orders", { bundle: "compleet", domain: { mode: "sub", name: "tweede" }, acceptTerms: true }, token)).json.orderId;
    ctx.zonderSlot = false;
    try { const r = await w.api(A, "POST", `/v1/orders/${o}/betalen`, {}, token); assert.equal(r.status, 403, r.text); assert.match(r.json.error, /nog niet bestellen/); }
    finally { ctx.zonderSlot = true; }
  });

  await t.test("elke maand betalen, ook aan het eind van een korte maand", async () => {
    mails();
    assert.equal((await stand()).nextPaymentDate, "2027-02-28");
    await op("2027-02-28"); await m.incasso();
    const b = await stand();
    assert.deepEqual([b.status, b.outstanding, b.nextPaymentDate], ["ready", null, "2027-03-28"]);
    assert.ok(b.payments.every((p: { status: string; invoiceId: string | null; terug?: object }) => p.status !== "paid" || !!p.invoiceId !== !!p.terug), "bij elke betaling een factuur, of je geld terug");
  });

  await t.test("een mislukte maand blijft openstaan tot hij betaald is, hoe vaak Mollie het ook probeert", async () => {
    const maand = (await stand()).bundle.monthly.value;
    await op("2027-03-28"); mails();
    const [mislukt] = await m.incasso("failed");
    let b = await stand();
    assert.deepEqual([b.status, b.outstanding.value], ["payment_problem", maand]);
    assert.ok(mails().some((x) => x.startsWith(`${KLANT} | `)), "de klant krijgt bericht");
    // Mollie probeert het de dagen erna nog eens: nog steeds één maand, en niet elke dag een mail.
    const sub = m.lopend()[0];
    for (const dag of ["2027-03-29", "2027-03-30"]) {
      await op(dag); sub.nextPaymentDate = dag; await m.incasso("failed"); sub.nextPaymentDate = "2027-04-28";
      b = await stand();
      assert.equal(b.outstanding.value, maand, "nog steeds één maand open");
    }
    assert.ok(mails().filter((x) => x.startsWith(`${KLANT} | `)).length <= 1, "geen mail bij elke poging");
    // De volgende maand lukt wel. Maart staat dan nog open.
    await op("2027-04-28"); await m.incasso();
    b = await stand();
    assert.deepEqual([b.status, b.outstanding?.value], ["payment_problem", maand], "een latere betaling dekt de oude maand niet");

    await op("2027-04-29");
    assert.match((await c.ok("POST", "/api/dienst/settle")).checkoutUrl, /^http/);
    await m.rondAf(id);
    b = await stand();
    assert.deepEqual([b.status, b.outstanding], ["ready", null]);
    // Mollie lukt het daarna alsnog: dan is maart twee keer betaald, en gaat er één keer terug.
    const terug = m.terug().length;
    Object.assign(w.up.st.mollie.payments.get(mislukt), { status: "paid", paidAt: new Date().toISOString() });
    await m.webhook(mislukt); await m.webhook(mislukt);
    assert.deepEqual(m.terug().slice(terug), [maand], "het dubbele gaat terug, één keer");
    maart = maand;
  });

  await t.test("Mollie stopt de incasso: betalen zet hem weer aan", async () => {
    const maand = (await stand()).bundle.monthly.value;
    await op("2027-05-28"); await m.incasso("failed");
    m.lopend()[0].status = "canceled";
    await op("2027-06-02");
    let b = await stand();
    assert.deepEqual([b.status, b.incassoStil, b.outstanding.value, b.nextPaymentDate], ["payment_problem", true, maand, null]);
    await c.ok("POST", "/api/dienst/settle"); await m.rondAf(id);
    b = await stand();
    assert.deepEqual([b.status, b.incassoStil, b.outstanding], ["ready", undefined, null]);
    assert.equal(m.lopend().length, 1, "er loopt weer precies één abonnement");
    assert.equal(b.nextPaymentDate, m.lopend()[0].nextPaymentDate);
    assert.ok(b.nextPaymentDate > "2027-06-02" && b.nextPaymentDate <= "2027-06-28", b.nextPaymentDate);
  });

  await t.test("een ander pakket, een teruggeboekte betaling, en na lange tijd opnieuw inloggen", async () => {
    const r = await c.ok("POST", "/api/dienst/bundle", { bundle: "ruim" });
    assert.equal(r.bundle.id, "ruim");
    let b = await stand();
    assert.equal(m.lopend()[0].amount.value, b.bundle.monthly.value, "de volgende afschrijving is het nieuwe bedrag");
    await op("2027-06-28"); const [juni] = await m.incasso();
    await op("2027-07-05"); await m.stornering(juni);
    b = await stand();
    assert.deepEqual([b.status, b.outstanding.value], ["payment_problem", b.bundle.monthly.value], "teruggeboekt telt als niet betaald");
    await c.ok("POST", "/api/dienst/settle"); await m.rondAf(id);
    assert.equal((await stand()).status, "ready");

    // Wie af en toe kijkt, blijft ingelogd. Na 90 dagen zonder kijken vraagt de Dienst een nieuwe code.
    for (const dag of ["2027-07-28", "2027-08-28", "2027-09-28", "2027-10-28"]) { await op(dag); await m.incasso(); assert.equal((await stand()).status, "ready"); }
    for (const dag of ["2027-11-28", "2027-12-28", "2028-01-28"]) { await op(dag); await m.incasso(); }
    const weg = await c.doe("GET", "/api/dienst/billing");
    assert.deepEqual([weg.status, weg.json.inloggen], [400, true], "het scherm laat dan het inloggen zien");
    await inloggen();
    b = await stand();
    assert.deepEqual([b.status, b.outstanding], ["ready", null]);
    const betaald = (b.payments as { status: string; invoiceId: string | null; terug?: { value: string } }[]).filter((p) => p.status === "paid");
    assert.equal(betaald.filter((p) => !p.invoiceId && !p.terug).length, 1, "alleen de teruggeboekte maand: die had al een factuur");
    assert.deepEqual(betaald.filter((p) => p.terug).map((p) => p.terug!.value), [maart, maart], "en wat dubbel was, ging terug");
  });

  await t.test("opgeschort: betalen kan nog, en daarna gaat de cloud vanzelf weer aan", async () => {
    await op("2028-02-28"); await m.incasso("failed");
    await suspendOrder(A.broker.ctx, id);
    let b = await stand();
    assert.equal(b.status, "suspended");
    assert.ok(Number(b.outstanding.value) > 0);
    assert.match((await c.doe("POST", "/api/dienst/bundle", { bundle: "compleet" })).json.error, /./);
    await c.ok("POST", "/api/dienst/settle"); await m.rondAf(id); await A.broker.idle();
    b = await w.until("weer aan", async () => { const x = await stand(); return x.status === "ready" && x; });
    assert.equal(b.outstanding, null);
    assert.ok(b.toegang, "er is een nieuwe toegang");
    await w.until("de console neemt de nieuwe toegang over", async () => { await stand(); return (await c.kluis()).console.dienst!.toegang === b.toegang; });
  });

  await t.test("opzeggen, bedenken, en na 30 dagen is het weg", async () => {
    let b = await stand();
    mails();
    await c.ok("POST", "/api/dienst/cancel");
    b = await stand();
    assert.deepEqual([b.status, b.canResume, m.lopend().length], ["cancelled", true, 0]);
    assert.ok(b.doorTot > b.endsAt, "bedenken kan tot de gegevens weg zijn");
    assert.ok(mails().some((x) => x.startsWith(`${KLANT} | `)));
    // Na de einddatum staat alles er nog: op een nieuw apparaat herstellen en toch doorgaan kan dan nog.
    const einde = todayNl(new Date(b.endsAt));
    await op(addDays(einde, 5));
    const { dienstOrderKit } = await import("../src/console/extras.js");
    assert.equal((await dienstOrderKit(await w.login(A, KLANT), A.PUBLIC)).order.id, id);
    await c.ok("POST", "/api/dienst/resume");
    b = await stand();
    assert.deepEqual([b.status, m.lopend().length], ["ready", 1]);
    assert.equal(b.nextPaymentDate, addDays(einde, 6), "de periode was om: morgen begint de nieuwe");

    await op(addDays(einde, 6)); await m.incasso();
    await c.ok("POST", "/api/dienst/cancel");
    b = await stand();
    const weg = todayNl(new Date(b.doorTot));
    await op(addDays(weg, -7)); await op(addDays(weg, 1));
    b = await stand();
    assert.equal(b.canResume, false);
    assert.match((await c.doe("POST", "/api/dienst/resume")).json.error, /Bestel opnieuw/);
  });
});

const addDays = (dag: string, n: number) => new Date(Date.parse(`${dag}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
