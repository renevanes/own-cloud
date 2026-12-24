/** De herroepingsknop: in de app (gaat vanzelf) en op de openbare pagina (medewerker voert uit), met bevestiging per mail. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { bedenktijdTot, pasen, vrijeDag } from "../src/broker/bedenktijd.js";
import { schoneNaam } from "../src/broker/herroepen.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { todayNl } from "../src/broker/context.js";
import { sha256 } from "../src/broker/db.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";

test("bedenktijd: 14 dagen, en door tot de eerste werkdag", () => {
  assert.equal(pasen(2026), "2026-04-05");
  assert.equal(pasen(2027), "2027-03-28");
  for (const d of ["2026-04-03", "2026-04-06", "2026-05-14", "2026-05-25", "2026-04-27", "2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"]) assert.ok(vrijeDag(d), d);
  for (const d of ["2026-04-07", "2026-12-24", "2026-12-28"]) assert.ok(!vrijeDag(d), d);
  const tot = (d: string) => bedenktijdTot({ created_at: Date.parse(`${d}T12:00:00Z`), paid_at: null });
  assert.equal(tot("2026-06-29"), "2026-07-13");
  assert.equal(tot("2026-06-27"), "2026-07-13", "zaterdag wordt maandag");
  assert.equal(tot("2026-12-11"), "2026-12-28", "eerste kerstdag, tweede kerstdag en zondag erbij");
  assert.equal(schoneNaam("  Rene van\nEs-Ö'Brien "), "Rene van Es-Ö'Brien");
  assert.doesNotMatch(schoneNaam("Klik https://kwaad.example/x"), /https?:\/\/|kwaad\.example/);
});

test("overeenkomst ontbinden", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "herroepen-"));
  const up = fakeUpstream();
  const U = `http://127.0.0.1:${await up.listening}`;
  const mails: { to: string; subject: string; text: string }[] = [];
  let mailStuk = false;
  const cfg = loadConfig({
    BROKER_DATA_DIR: dir, BROKER_PUBLIC_URL: "https://dienst.test",
    MOLLIE_API_KEY: "test_mollie", MOLLIE_API_URL: `${U}/mollie`,
    OPENPROVIDER_USERNAME: "op", OPENPROVIDER_PASSWORD: "op", OPENPROVIDER_URL: `${U}/op`,
    DESEC_TOKEN: "desec-dienst", DESEC_URL: `${U}/desec`,
    SCW_SECRET_KEY: "scw", SCW_ORGANIZATION_ID: "org-1", SCW_API_URL: `${U}/scw`,
    BROKER_ADMIN_EMAIL: "beheer@dienst.test", BROKER_COMPANY_NAME: "Testdienst",
  });
  const broker = await createBroker(cfg, { zonderSlot: true, mail: { async send(to, subject, text) { if (mailStuk) throw new Error("mail stuk"); mails.push({ to, subject, text }); } } });
  t.after(async () => { await broker.close(); await up.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { db } = broker.ctx, mollie = up.st.mollie;
  const DAG = 86400_000;

  const call = async (method: "GET" | "POST", url: string, body?: unknown, auth?: string) => {
    const r = await broker.app.inject({ method, url, headers: { ...(auth ? { authorization: auth } : {}) }, ...(body !== undefined ? { payload: body as object } : {}) });
    let json: any = null; try { json = r.json(); } catch { /* html */ }
    return { status: r.statusCode, json, text: r.body, headers: r.headers };
  };
  const form = async (velden: Record<string, string>) => {
    const r = await broker.app.inject({ method: "POST", url: "/herroepen", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(velden).toString() });
    return { status: r.statusCode, text: r.body };
  };
  let n = 0;
  /** Een betaalde bestelling met een lopend abonnement, een aantal dagen geleden. */
  const bestel = (email: string, domein: string, dagen = 1) => {
    const k = ++n, id = `${k}`.padStart(16, "a"), cid = `cus${k}`, at = Date.now() - dagen * DAG, token = `${k}`.padStart(64, "b");
    db.prepare("INSERT INTO customers (id, email, mollie_customer_id, created_at) VALUES (?, ?, ?, ?)").run(cid, email, `cst_${k}`, at);
    db.prepare("INSERT INTO sessions (token_hash, customer_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(sha256(token), cid, Date.now() + DAG, at);
    db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, mollie_payment_id, mollie_subscription_id, subscription_start, created_at, paid_at) VALUES (?, ?, 'compleet', ?, 'own', 'ready', '24.95', ?, ?, ?, ?, ?)")
      .run(id, cid, domein, `tr_${k}`, `sub_${k}`, todayNl(new Date(at + 30 * DAG)), at, at);
    betaal(id, `tr_${k}`, "24.95", at);
    mollie.subscriptions.push({ id: `sub_${k}`, customerId: `cst_${k}`, status: "active", metadata: { orderId: id } });
    return { id, token: `Bearer ${token}`, sub: `sub_${k}` };
  };
  const betaal = (order: string, id: string, bedrag: string, at = Date.now()) => {
    db.prepare("INSERT INTO payments (id, order_id, status, amount, updated_at, kind, created_at, paid_at) VALUES (?, ?, 'paid', ?, ?, 'first', ?, ?)").run(id, order, bedrag, at, at, at);
    mollie.payments.set(id, { id, status: "paid", amount: { currency: "EUR", value: bedrag } });
  };
  const status = (id: string) => db.prepare("SELECT status, ends_at FROM orders WHERE id = ?").get(id) as { status: string; ends_at: string };
  const mailsAan = (to: string, re: RegExp) => mails.filter((m) => m.to === to && re.test(m.subject));

  await t.test("in de app: vanzelf gestopt, terugbetaald en bevestigd", async () => {
    const o = bestel("anna@klant.test", "anna.test");
    let b = (await call("GET", `/v1/orders/${o.id}/billing`, undefined, o.token)).json;
    assert.match(b.herroepen.tot, /^\d{4}-\d\d-\d\d$/);
    assert.equal((await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: " " }, o.token)).status, 400);
    assert.equal((await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: "Anna" })).status, 401);
    const r = await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: "Anna de Vries" }, o.token);
    assert.equal(r.status, 200, r.text);
    await broker.idle();
    assert.deepEqual(status(o.id), { status: "cancelled", ends_at: todayNl() });
    assert.ok(!mollie.subscriptions.some((s: any) => s.id === o.sub && s.status === "active"), "incasso gestopt");
    assert.deepEqual(mollie.refunds.map((x: any) => x.amount.value), ["24.95"]);
    const [ack] = mailsAan("anna@klant.test", /ontvangstbevestiging/);
    assert.match(ack.text, /Ontvangen op: \d+ \w+ \d{4} om \d\d:\d\d uur/);
    assert.match(ack.text, /Naam: Anna de Vries/);
    assert.match(ack.text, /anna\.test/);
    assert.ok(ack.text.includes(r.json.kenmerk));
    assert.match(mailsAan("anna@klant.test", /gestopt/)[0].text, /€ 24,95/);
    assert.equal(mailsAan("anna@klant.test", /opgezegd/).length, 0, "geen verwarrende opzegmail");
    b = (await call("GET", `/v1/orders/${o.id}/billing`, undefined, o.token)).json;
    assert.equal(b.herroepen.status, "verwerkt");
    assert.equal(b.herroepen.terug.value, "24.95");
    assert.equal(b.canResume, false);
    // Nog eens: dezelfde herroeping, niets dubbel.
    assert.equal((await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: "Anna" }, o.token)).json.kenmerk, r.json.kenmerk);
    await broker.idle();
    assert.equal(mollie.refunds.length, 1);
    assert.equal(mailsAan("anna@klant.test", /ontvangstbevestiging/).length, 1);
    // Een betaling die daarna nog binnenkomt, gaat ook terug.
    betaal(o.id, "tr_laat", "24.95");
    await broker.runLoop(); await broker.runLoop();
    assert.equal(mollie.refunds.length, 2);
  });

  await t.test("mail of Mollie doet het even niet: de lus maakt het af", async () => {
    const o = bestel("bram@klant.test", "bram.test"), voor = mollie.refunds.length;
    mailStuk = true; mollie.failRefund = true;
    assert.equal((await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: "Bram" }, o.token)).status, 200);
    await broker.idle();
    assert.equal((db.prepare("SELECT status, ack_at FROM herroepingen WHERE order_id = ?").get(o.id) as any).status, "uitvoeren");
    mailStuk = false; mollie.failRefund = false;
    db.prepare("UPDATE herroepingen SET next_at = 0").run();
    await broker.runLoop();
    assert.equal((db.prepare("SELECT status FROM herroepingen WHERE order_id = ?").get(o.id) as any).status, "verwerkt");
    assert.equal(mollie.refunds.length, voor + 1);
    assert.equal(mailsAan("bram@klant.test", /ontvangstbevestiging/).length, 1);
  });

  await t.test("na de bedenktijd: geen knop, wel een eerlijke melding", async () => {
    const o = bestel("cor@klant.test", "cor.test", 40);
    assert.equal((await call("GET", `/v1/orders/${o.id}/billing`, undefined, o.token)).json.herroepen, null);
    const r = await call("POST", `/v1/orders/${o.id}/herroepen`, { naam: "Cor" }, o.token);
    assert.equal(r.status, 409);
    assert.match(r.json.error, /bedenktijd liep tot en met/);
    assert.equal(status(o.id).status, "ready");
  });

  await t.test("openbare pagina: twee stappen, zonder account; een medewerker voert uit", async () => {
    const o = bestel("dirk@klant.test", "dirk.test"), voor = mollie.refunds.length;
    const leeg = await call("GET", "/herroepen?bestelling=dirk.test");
    assert.equal(leeg.status, 200);
    assert.match(leeg.text, /Hier de overeenkomst ontbinden/);
    assert.match(leeg.text, /value="dirk\.test"/);
    assert.match(String(leeg.headers["content-security-policy"]), /form-action 'self'/);
    const v = { naam: "Dirk <b>", email: "Dirk@klant.test", bestelling: "https://cloud.dirk.test/" };
    let r = await form({ ...v, stap: "1" });
    assert.match(r.text, /Ontbinding bevestigen/);
    assert.doesNotMatch(r.text, /<b>/);
    assert.equal(db.prepare("SELECT 1 FROM herroepingen WHERE order_id = ?").get(o.id), undefined, "nog niets vastgelegd");
    assert.equal((await form({ ...v, email: "ander@klant.test", stap: "2" })).status, 404);
    r = await form({ ...v, stap: "2" });
    assert.equal(r.status, 200);
    assert.match(r.text, /We hebben het ontvangen/);
    await broker.idle();
    assert.equal(mailsAan("dirk@klant.test", /ontvangstbevestiging/).length, 1);
    assert.equal(mailsAan("beheer@dienst.test", /Herroeping ontvangen: dirk\.test/).length, 1);
    assert.equal(status(o.id).status, "ready", "niet vanzelf: iemand anders kan dit ook invullen");
    assert.equal(mollie.refunds.length, voor);
    await form({ ...v, stap: "2" });
    await broker.idle();
    assert.equal(mailsAan("dirk@klant.test", /ontvangstbevestiging/).length, 1, "geen tweede mail");

    // Beheer
    const staff = (role: string) => { const token = role.padEnd(64, "0").replace(/[^0-9a-f]/g, "0"); db.prepare("INSERT INTO staff (id, email, role, created_at) VALUES (?, ?, ?, ?)").run(role, `${role}@dienst.test`, role, Date.now()); db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(token), role, Date.now(), Date.now()); return `Staff ${token}`; };
    const support = staff("support"), eigenaar = staff("eigenaar");
    const lijst = (await call("GET", "/v1/admin/herroepingen", undefined, support)).json.herroepingen;
    const rij = lijst.find((x: any) => x.orderId === o.id);
    assert.equal(lijst[0].id, rij.id, "wat nog moet staat bovenaan");
    assert.equal((await call("POST", `/v1/admin/herroepingen/${rij.id}/uitvoeren`, {}, support)).status, 403);
    assert.equal((await call("GET", "/v1/admin/overview", undefined, support)).json.herroepingen, 1);
    const u = await call("POST", `/v1/admin/herroepingen/${rij.id}/uitvoeren`, {}, eigenaar);
    assert.deepEqual([u.status, u.json.status, u.json.refunded], [200, "verwerkt", "24.95"], u.text);
    assert.equal(status(o.id).status, "cancelled");
    assert.equal((await call("POST", `/v1/admin/herroepingen/${rij.id}/uitvoeren`, {}, eigenaar)).status, 409);

    // Niet van de klant: afsluiten met een reden; daarna kan de klant het zelf nog wel.
    const e = bestel("eva@klant.test", "eva.test");
    await form({ naam: "Iemand", email: "eva@klant.test", bestelling: e.id, stap: "2" });
    const rijE = (await call("GET", "/v1/admin/herroepingen", undefined, eigenaar)).json.herroepingen.find((x: any) => x.orderId === e.id);
    assert.equal((await call("POST", `/v1/admin/herroepingen/${rijE.id}/afsluiten`, { note: "" }, eigenaar)).status, 400);
    assert.equal((await call("POST", `/v1/admin/herroepingen/${rijE.id}/afsluiten`, { note: "Klant deed dit niet zelf" }, eigenaar)).status, 200);
    assert.ok((await call("GET", `/v1/orders/${e.id}/billing`, undefined, e.token)).json.herroepen.tot);
    assert.equal(status(e.id).status, "ready");
  });

  await t.test("in het Engels, en in de voorwaarden", async () => {
    const r = await broker.app.inject({ method: "GET", url: "/herroepen", headers: { "accept-language": "en" } });
    assert.match(r.body, /Withdraw from the contract here/);
    assert.match(r.body, /lang="en"/);
    const v = voorbeeld(broker.ctx, "voorwaarden");
    assert.match(v, /https:\/\/dienst\.test\/herroepen/);
    assert.match(v, /binnen 14 dagen/);
  });
});
