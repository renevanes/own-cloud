/** Post van de Dienst: een mail raakt niet kwijt, de beheerder krijgt één mail over één storing, en stilte telt pas als de Dienst zelf luisterde. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBroker } from "../src/broker/app.js";
import { checkHealth } from "../src/broker/bewaking.js";
import { loadConfig } from "../src/broker/config.js";
import { getSetting, setSetting } from "../src/broker/db.js";
import { meldGrens } from "../src/broker/grenzen.js";
import { trySend } from "../src/broker/mail.js";
import { naVerzenden, stuurPost, uitDeRij, voorBeheer, voorKlant } from "../src/broker/post.js";
import { klok } from "./helpers/klok.js";

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;

test("post van de Dienst", { timeout: 60_000 }, async (t) => {
  klok.aan();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dienst-post-")), mails: { to: string; subject: string; text: string }[] = [];
  let stuk: Error | null = null;
  const start = () => createBroker(loadConfig({ BROKER_DATA_DIR: dir, BROKER_PUBLIC_URL: "https://dienst.test", BROKER_ADMIN_EMAIL: "beheer@dienst.test" }), { zonderSlot: true, mail: { async send(to, subject, text) { if (stuk) throw stuk; mails.push({ to, subject, text }); } } });
  let broker = await start();
  t.after(async () => { klok.uit(); await broker.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const db = () => broker.ctx.db, rij = () => db().prepare("SELECT COUNT(*) FROM post").pluck().get() as number;
  const naar = (aan: string) => mails.filter((m) => m.to === aan).map((m) => m.subject);

  await t.test("lukt een mail niet, dan komt hij later alsnog, ook na een herstart", async () => {
    stuk = new Error("mailserver weg");
    assert.equal(await trySend(broker.ctx.mail, "anna@klant.test", "Je factuur", "Hoi"), true, "staat in de rij");
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "dienst.sqlite-wal"), "latin1"), /Je factuur/, "versleuteld bewaard");
    await broker.close(); broker = await start(); stuk = null;
    await stuurPost(broker.ctx); assert.equal(mails.length, 0, "even wachten");
    klok.verder(2 * MIN); await stuurPost(broker.ctx); await stuurPost(broker.ctx);
    assert.deepEqual(naar("anna@klant.test"), ["Je factuur"]); assert.equal(rij(), 0);
  });

  await t.test("een adres dat niet bestaat blijft niet terugkomen, en na drie dagen houdt het op", async () => {
    stuk = Object.assign(new Error("bestaat niet"), { responseCode: 550 });
    assert.equal(await trySend(broker.ctx.mail, "weg@klant.test", "x", "y"), false);
    voorKlant(broker.ctx, { email: "weg@klant.test" }, "x", "y"); await stuurPost(broker.ctx); assert.equal(rij(), 0);
    stuk = new Error("mailserver weg"); voorKlant(broker.ctx, { email: "bram@klant.test" }, "x", "y"); await stuurPost(broker.ctx); assert.equal(rij(), 1);
    klok.verder(4 * DAG); await stuurPost(broker.ctx); assert.equal(rij(), 0); stuk = null;
  });

  await t.test("na het versturen hoort het onderdeel het; wat nog niet weg is kan eruit", async () => {
    const weg: string[] = []; naVerzenden.proef = (_c, k) => { weg.push(k.join("+")); };
    voorKlant(broker.ctx, { email: "a@klant.test" }, "A", "x", "proef:1:o"); voorKlant(broker.ctx, { email: "b@klant.test" }, "B", "x", "proef:2:o");
    assert.ok(uitDeRij(broker.ctx, "proef:2:o")); await stuurPost(broker.ctx);
    assert.deepEqual(weg, ["1+o"]); assert.deepEqual(naar("b@klant.test"), []); assert.ok(!uitDeRij(broker.ctx, "proef:1:o"));
    delete naVerzenden.proef;
  });

  await t.test("de beheerder krijgt het eerste bericht meteen en de rest samen", async () => {
    mails.length = 0; const { ctx } = broker, meld = (n: number) => voorBeheer(ctx, "storing", `Ongezonde cloud: k${n}`, `Bestelling k${n}`, `k${n}: ongezond`);
    meld(1); await stuurPost(ctx); for (let i = 2; i <= 150; i++) meld(i); await stuurPost(ctx);
    assert.deepEqual(naar("beheer@dienst.test"), ["Ongezonde cloud: k1"]);
    klok.verder(16 * MIN); await Promise.all([stuurPost(ctx), stuurPost(ctx), stuurPost(ctx)]);
    assert.deepEqual(naar("beheer@dienst.test").slice(1), ["149 clouds hebben een probleem"]);
    assert.match(mails[1].text, /- k2: ongezond\n[^]*- k101: ongezond\n\nEn nog 49\./);
  });

  await t.test("een grens bij een aanbieder: één mail per dag, en niet voor even wachten", async () => {
    mails.length = 0; const vol = { bij: "deSEC", wat: "het aantal domeinen in je account", wachtMs: UUR, vol: true };
    for (let i = 0; i < 5; i++) await meldGrens(broker.ctx, vol);
    await meldGrens(broker.ctx, { bij: "deSEC", wat: "te veel vragen op een dag", wachtMs: MIN, vol: false });
    assert.deepEqual(naar("beheer@dienst.test"), ["Grens bereikt bij deSEC"]); assert.match(mails[0].text, /support@desec\.io/);
    klok.verder(25 * UUR); await meldGrens(broker.ctx, vol); assert.equal(mails.length, 2);
  });

  await t.test("stil: niet als de Dienst zelf weg was, wel als één cloud zwijgt, en niet voor iedereen tegelijk", async () => {
    const { ctx } = broker, d = db(), n = 12;
    d.prepare("INSERT INTO customers (id, email, created_at) VALUES ('c', 'c@klant.test', 1)").run();
    for (let i = 0; i < n; i++) d.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at, paid_at) VALUES (?, 'c', 'klein', ?, 'own', 'ready', '9.95', '{}', 1, 1)").run(`o${i}`, `k${i}.test`);
    const hoort = (van = 0) => { for (let i = van; i < n; i++) d.prepare("INSERT INTO health (order_id, reported_at, version, healthy, problems, nodes) VALUES (?, ?, '1.1', 1, '[]', '[]') ON CONFLICT(order_id) DO UPDATE SET reported_at = excluded.reported_at").run(`o${i}`, Date.now()); };
    const vlag = () => d.prepare("SELECT order_id FROM health WHERE flagged_at IS NOT NULL").pluck().all() as string[];
    /** Tien minuten tegelijk verder, zoals de Dienst gewoon draait. */
    const loop = async (uren: number, van = 0) => { for (let i = 0; i < uren * 6; i++) { klok.verder(10 * MIN); if (van < n) hoort(van); await checkHealth(ctx); } };
    mails.length = 0; hoort(); await checkHealth(ctx);
    klok.verder(9 * UUR); await checkHealth(ctx); await loop(1, n);
    assert.deepEqual(vlag(), [], "de Dienst was zelf negen uur weg");
    hoort(); await loop(8, 1);
    assert.deepEqual(vlag(), ["o0"]); assert.deepEqual(naar("beheer@dienst.test"), ["Cloud meldt zich niet: k0.test"]);
    hoort(); await checkHealth(ctx); assert.deepEqual(vlag(), [], "hij meldt zich weer");
    mails.length = 0; await loop(8, n);
    assert.deepEqual(vlag(), []); assert.deepEqual(naar("beheer@dienst.test"), ["Bijna geen enkele cloud meldt zich"]);
    assert.ok(getSetting(d, "stil_gemeld")); setSetting(d, "stil_gemeld", null);
  });
});
