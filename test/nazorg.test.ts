/** Nazorg: teruggeboekte betalingen, terugbetalingen die blijven hangen, en opruimen na het einde. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { getOrder, type PaymentRow } from "../src/broker/db.js";
import { handleWebhook } from "../src/broker/payments.js";
import { refundLeft, refundPayment } from "../src/broker/terugbetalen.js";
import { outstandingOf } from "../src/broker/billing.js";
import { bewaarTot, opruimBerichten, opTeRuimen, terugbetalingenVast, volgTerugbetalingen } from "../src/broker/nazorg.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";

const DAG = 86400_000;

test("nazorg", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nazorg-"));
  const up = fakeUpstream();
  const U = `http://127.0.0.1:${await up.listening}`;
  const mails: { to: string; subject: string; text: string }[] = [];
  const broker = await createBroker(loadConfig({ BROKER_DATA_DIR: dir, BROKER_PUBLIC_URL: "https://dienst.test", MOLLIE_API_KEY: "test_mollie", MOLLIE_API_URL: `${U}/mollie`, BROKER_ADMIN_EMAIL: "beheer@dienst.test" }),
    { mail: { async send(to, subject, text) { mails.push({ to, subject, text }); } } });
  t.after(async () => { await broker.close(); await up.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { ctx } = broker, { db } = ctx, mollie = up.st.mollie;
  const eur = (value: string) => ({ currency: "EUR", value });
  const pay = (id: string) => db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as PaymentRow;
  const facturen = () => (db.prepare("SELECT payment_id FROM invoices ORDER BY seq").all() as { payment_id: string }[]).map((x) => x.payment_id);
  const naar = (to: string, re: RegExp) => mails.filter((m) => m.to === to && re.test(m.subject)).length;
  db.prepare("INSERT INTO customers (id, email, mollie_customer_id, created_at) VALUES ('c', 'anna@klant.test', 'cst_1', 1)").run();
  db.prepare(`INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at, paid_at, mollie_payment_id, mollie_subscription_id, subscription_start, kit_enc)
    VALUES ('o', 'c', 'compleet', 'anna.test', 'own', 'ready', '24.95', '{}', 1, ?, 'tr_eerste', 'sub_1', '2026-11-01', x'00')`).run(Date.now() - 60 * DAG);
  mollie.subscriptions.push({ id: "sub_1", customerId: "cst_1", status: "active", nextPaymentDate: "2099-01-01", metadata: { orderId: "o" } });
  const betaling = (id: string, extra: object = {}) => mollie.payments.set(id, { id, status: "paid", customerId: "cst_1", amount: eur("24.95"), createdAt: new Date().toISOString(), paidAt: new Date().toISOString(), ...extra });

  await t.test("een teruggeboekte incasso staat open, en levert geen tweede factuur op", async () => {
    betaling("tr_maand", { subscriptionId: "sub_1", sequenceType: "recurring" });
    await handleWebhook(ctx, "tr_maand");
    assert.deepEqual(facturen(), ["tr_maand"]);
    betaling("tr_maand", { subscriptionId: "sub_1", sequenceType: "recurring", amountChargedBack: eur("24.95") });
    await handleWebhook(ctx, "tr_maand");
    await handleWebhook(ctx, "tr_maand");
    assert.equal(getOrder(db, "o")!.status, "payment_problem");
    assert.equal(outstandingOf(ctx, getOrder(db, "o")!)!.cents, 2495);
    assert.equal(naar("anna@klant.test", /teruggeboekt/), 1);
    assert.equal(naar("beheer@dienst.test", /teruggeboekt/), 1, "één melding");

    betaling("tr_alsnog", { metadata: { orderId: "o", purpose: "settle" } });
    db.prepare("INSERT INTO payments (id, order_id, status, kind, amount, covers, created_at, updated_at) VALUES ('tr_alsnog', 'o', 'open', 'settle', '24.95', '[\"tr_maand\"]', 1, 1)").run();
    await handleWebhook(ctx, "tr_alsnog");
    assert.equal(getOrder(db, "o")!.status, "ready");
    assert.deepEqual(facturen(), ["tr_maand"], "die maand had al een factuur");
  });

  await t.test("ook de eerste betaling kan terug; een ingetrokken terugboeking maakt alles weer goed", async () => {
    betaling("tr_eerste", { amountChargedBack: eur("24.95") });
    await handleWebhook(ctx, "tr_eerste");
    assert.equal(getOrder(db, "o")!.status, "payment_problem");
    assert.equal(outstandingOf(ctx, getOrder(db, "o")!)!.cents, 2495);
    betaling("tr_eerste", { amountChargedBack: eur("0.00") });
    await handleWebhook(ctx, "tr_eerste");
    assert.equal(getOrder(db, "o")!.status, "ready");
  });

  await t.test("een terugbetaling die wacht of mislukt, valt op en kan opnieuw", async () => {
    const r = await refundPayment(ctx, pay("tr_eerste"), { description: "Terug" });
    assert.equal(refundLeft(ctx, pay("tr_eerste")), 0);
    const echt = mollie.refunds.find((x) => x.id === r.id)!;
    echt.status = "queued";
    await volgTerugbetalingen(ctx);
    assert.equal(terugbetalingenVast(ctx), 0, "een dag wachten is gewoon");
    db.prepare("UPDATE refunds SET created_at = ? WHERE id = ?").run(Date.now() - 4 * DAG, r.id);
    await volgTerugbetalingen(ctx, Date.now() + 7 * 3600_000);
    await volgTerugbetalingen(ctx, Date.now() + 14 * 3600_000);
    assert.equal(terugbetalingenVast(ctx), 1);
    assert.equal(naar("beheer@dienst.test", /Terugbetaling niet gelukt/), 1, "één mail");
    echt.status = "failed";
    await volgTerugbetalingen(ctx, Date.now() + 21 * 3600_000);
    assert.equal(refundLeft(ctx, pay("tr_eerste")), 2495, "opnieuw terugbetalen kan");
    const n = await refundPayment(ctx, pay("tr_eerste"), { description: "Terug" });
    mollie.refunds.find((x) => x.id === n.id)!.status = "refunded";
    await volgTerugbetalingen(ctx, Date.now() + 28 * 3600_000);
    const calls = up.calls.length;
    await volgTerugbetalingen(ctx, Date.now() + 99 * 3600_000);
    assert.equal(up.calls.length, calls, "wat klaar is, wordt niet meer nagekeken");
  });

  await t.test("30 dagen na het einde: eerst de klant, dan de aanbieder, nooit vanzelf wissen", async () => {
    assert.equal(bewaarTot(getOrder(db, "o")!), null, "loopt nog");
    db.prepare("UPDATE orders SET status = 'cancelled', ends_at = '2026-06-01' WHERE id = 'o'").run();
    assert.equal(bewaarTot(getOrder(db, "o")!), "2026-07-01");
    mails.length = 0;
    await opruimBerichten(ctx, "2026-06-20");
    assert.equal(mails.length, 0);
    await opruimBerichten(ctx, "2026-06-24");
    await opruimBerichten(ctx, "2026-06-30");
    assert.deepEqual(mails.map((m) => m.to), ["anna@klant.test"]);
    assert.match(mails[0].text, /tot en met 1 juli 2026/);
    assert.equal(opTeRuimen(ctx, "2026-07-01").length, 0);
    await opruimBerichten(ctx, "2026-07-02");
    await opruimBerichten(ctx, "2026-07-03");
    assert.deepEqual(mails.map((m) => m.to), ["anna@klant.test", "beheer@dienst.test"]);
    assert.equal(opTeRuimen(ctx, "2026-07-02").length, 1);
    assert.ok(getOrder(db, "o")!.kit_enc, "niets gewist");
    db.prepare("UPDATE orders SET state = ? WHERE id = 'o'").run(JSON.stringify({ cleanedAt: 1 }));
    assert.equal(opTeRuimen(ctx, "2026-07-02").length, 0);
  });
});
