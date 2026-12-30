/** Klaar voor klanten: het slot op bestellen, de acht punten, de afspraken over hulp en het register van datalekken. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { sha256 } from "../src/broker/db.js";
import { antwoordVoor, PUNTEN } from "../src/broker/gereed.js";
import { maandLater } from "../src/broker/incidenten.js";
import { SOORTEN, voorbeeld } from "../src/broker/juridisch.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";

const UUR = 3600_000;

test("antwoord binnen een aantal werkdagen", () => {
  const voor = (d: string, n: number) => antwoordVoor(Date.parse(`${d}T12:00:00Z`), n);
  assert.equal(voor("2026-06-29", 2), "2026-07-01");
  assert.equal(voor("2026-07-03", 1), "2026-07-06", "vrijdag wordt maandag");
  assert.equal(voor("2026-12-24", 1), "2026-12-28", "kerst en het weekend tellen niet");
});

test("klaar voor klanten", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gereed-"));
  const up = fakeUpstream();
  const U = `http://127.0.0.1:${await up.listening}`;
  const mails: { to: string; subject: string; text: string }[] = [];
  const cfg = loadConfig({
    BROKER_DATA_DIR: dir, BROKER_PUBLIC_URL: "https://dienst.test", MOLLIE_API_KEY: "test_mollie", MOLLIE_API_URL: `${U}/mollie`,
    DESEC_TOKEN: "d", DESEC_URL: `${U}/desec`, SCW_SECRET_KEY: "s", SCW_ORGANIZATION_ID: "o", SCW_API_URL: `${U}/scw`,
    BROKER_COMPANY_NAME: "Testdienst", BROKER_COMPANY_ADDRESS: "Straat 1, 1000 AA Plaats", BROKER_COMPANY_KVK: "12345678", BROKER_SMTP_URL: "smtp://127.0.0.1:1",
  });
  const broker = await createBroker(cfg, { mail: { async send(to, subject, text) { mails.push({ to, subject, text }); } } });
  t.after(async () => { await broker.close(); await up.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { db } = broker.ctx;
  const call = async (method: "GET" | "POST" | "PUT", url: string, auth: string, body?: unknown) => {
    const r = await broker.app.inject({ method, url, headers: { authorization: auth }, ...(body !== undefined ? { payload: body as object } : {}) });
    return { status: r.statusCode, json: r.json() as any };
  };
  let k = 0;
  const klant = (email: string) => {
    const token = String(++k).padStart(64, "a");
    db.prepare("INSERT INTO customers (id, email, created_at) VALUES (?, ?, 1)").run(`c${k}`, email);
    db.prepare("INSERT INTO sessions (token_hash, customer_id, expires_at, created_at) VALUES (?, ?, ?, 1)").run(sha256(token), `c${k}`, Date.now() + 1e9);
    return { id: `c${k}`, auth: `Bearer ${token}` };
  };
  const staff = (role: string) => {
    const token = String(++k).padStart(64, "c");
    db.prepare("INSERT INTO staff (id, email, role, created_at, totp_enc) VALUES (?, ?, ?, 1, ?)").run(role, `${role}@dienst.test`, role, Buffer.from("x"));
    db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(token), role, Date.now(), Date.now());
    return `Staff ${token}`;
  };
  const bestelling = (id: string, customer: string, status: string) =>
    db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at, paid_at) VALUES (?, ?, 'compleet', ?, 'own', ?, '24.95', '{}', 1, 1)").run(id, customer, `${id}.test`, status);
  const eigenaar = staff("eigenaar"), beheer = staff("beheer");
  const anna = klant("anna@klant.test"), proef = klant("eigenaar@dienst.test");
  const bestel = (auth: string, domein: string) => call("POST", "/v1/orders", auth, { bundle: "compleet", acceptTerms: true, domain: { mode: "own", name: domein } });

  await t.test("bestellen is dicht, behalve voor een medewerker", async () => {
    assert.equal((await call("GET", "/v1/info", "")).json.bestellen, false);
    const r = await bestel(anna.auth, "anna.test");
    assert.equal(r.status, 403);
    assert.match(r.json.error, /nog niet bestellen/);
    assert.equal(up.calls.filter((c) => c.path.startsWith("/mollie")).length, 0, "Mollie is niet gebeld");
    assert.equal((await call("POST", "/v1/admin/gereed/code", beheer, {})).status, 403);
    const code = (await call("POST", "/v1/admin/gereed/code", eigenaar, {})).json;
    const in_ = await call("POST", "/v1/auth/verify", "", { email: code.email, code: code.code });
    assert.equal(in_.status, 200, "inloggen als klant zonder mail");
    const p = await bestel(proef.auth, "proef.test");
    assert.equal(p.status, 200, JSON.stringify(p.json));
    assert.ok(p.json.checkoutUrl);
  });

  await t.test("een punt aftekenen kan pas als de feiten kloppen", async () => {
    assert.equal((await call("GET", "/v1/admin/gereed", beheer)).status, 403, "alleen de eigenaar");
    const v = (await call("GET", "/v1/admin/gereed", eigenaar)).json;
    assert.equal(v.punten.length, 8);
    assert.equal(v.klaar, 0);
    const teken = (id: string, bewijs = "Zelf geprobeerd en gezien") => call("POST", `/v1/admin/gereed/punt/${id}`, eigenaar, { klaar: true, bewijs });
    assert.equal((await teken("klantweg")).status, 409);
    assert.equal((await teken("terugzetten", "ja")).status, 400);
    assert.equal((await teken("onbekend")).status, 404);
    assert.equal((await teken("terugzetten")).json.klaar, 1);
    assert.equal((await call("POST", "/v1/admin/gereed/punt/terugzetten", eigenaar, { klaar: false })).json.klaar, 0);
    const open = await call("POST", "/v1/admin/gereed/bestellen", eigenaar, { open: true, sure: true });
    assert.equal(open.status, 409);
    assert.match(open.json.error, /Mail komt aan/);
    assert.equal((await bestel(anna.auth, "anna.test")).status, 403);
  });

  await t.test("afspraken staan in de voorwaarden en bij Hulp, en een vraag kan te laat zijn", async () => {
    assert.equal((await call("PUT", "/v1/admin/gereed/afspraken", eigenaar, { antwoordDagen: 0, storingDagen: 1, stopDagen: 60 })).status, 400);
    const v = await call("PUT", "/v1/admin/gereed/afspraken", eigenaar, { antwoordDagen: "3", storingDagen: "1", stopDagen: "90", vervanger: "Kim de Vries" });
    assert.equal(v.json.afspraken.antwoordDagen, 3);
    const tekst = voorbeeld(broker.ctx, "voorwaarden");
    assert.match(tekst, /binnen 3 werkdagen antwoord/);
    assert.match(tekst, /binnen 1 werkdag aan een oplossing/);
    assert.match(tekst, /minstens 90 dagen vooraf/);
    assert.match(tekst, /vaste vervanger/);
    assert.doesNotMatch(tekst, /Kim/, "geen naam in een openbare tekst");
    const oud = Date.now() - 14 * 24 * UUR;
    db.prepare("INSERT INTO tickets (id, customer_id, subject, status, created_at, updated_at) VALUES ('t1', ?, 'Vraag', 'open', ?, ?), ('t2', ?, 'Nieuw', 'open', ?, ?)").run(anna.id, oud, oud, anna.id, Date.now(), Date.now());
    assert.equal((await call("GET", "/v1/tickets", anna.auth)).json.hulp.antwoordDagen, 3);
    const l = (await call("GET", "/v1/admin/tickets", beheer)).json.tickets;
    assert.deepEqual(l.map((x: any) => [x.id, x.teLaat]).sort(), [["t1", true], ["t2", false]]);
    assert.equal((await call("GET", "/v1/admin/overview", eigenaar)).json.teLaat, 1);
  });

  await t.test("een oefening gaat nooit naar klanten, een echt datalek wel", async () => {
    bestelling("anna", anna.id, "ready");
    bestelling("bert", klant("bert@klant.test").id, "ready");
    mails.length = 0;
    const maak = (b: object) => call("POST", "/v1/admin/incidenten", beheer, { titel: "Back-up open", wat: "Een back-up was kort leesbaar.", ...b });
    const meld = (id: string, soort: string, extra: object = {}) => call("POST", `/v1/admin/incidenten/${id}/melding`, beheer, { soort, note: "Dit is wat er is gebeurd en wat wij doen.", ...extra });
    assert.equal((await maak({ wat: "kort" })).status, 400);
    const o = (await maak({ oefening: true, ontdektAt: Date.now() - 50 * UUR })).json;
    assert.deepEqual(o.meldingen.map((m: any) => [m.soort, m.teLaat]), [["klanten", true], ["ap", false]]);
    assert.equal((await meld(o.id, "enisa")).status, 400);
    assert.equal((await meld(o.id, "klanten")).json.verstuurd, null);
    assert.equal(mails.length, 0);
    assert.equal((await call("GET", "/v1/announcements", anna.auth)).json.announcements.length, 0);
    assert.equal((await call("POST", `/v1/admin/incidenten/${o.id}/afronden`, beheer, { maatregelen: "Alles nagelopen." })).status, 409, "AP nog niet gedaan");
    await meld(o.id, "ap", { nodig: false, note: "Het was een oefening." });
    assert.equal((await call("POST", `/v1/admin/incidenten/${o.id}/afronden`, beheer, { maatregelen: "Alles nagelopen." })).json.status, "afgerond");

    const e = (await maak({ software: true, orderIds: ["anna"] })).json;
    assert.equal(e.meldingen[0].soort, "enisa");
    assert.equal(e.meldingen[0].voor - e.ontdektAt, 24 * UUR);
    assert.deepEqual((await meld(e.id, "klanten")).json.verstuurd, { klanten: 1, verstuurd: 1 });
    assert.deepEqual(mails.map((m) => m.to), ["anna@klant.test"], "alleen wie het raakt");
    assert.equal((await meld(e.id, "klanten")).status, 409, "niet twee keer");
    assert.equal((await call("GET", "/v1/announcements", anna.auth)).json.announcements.length, 1);
  });

  await t.test("een misbruikte fout of een ernstig voorval: eerste melding, aanvulling en eindverslag, elk met zijn termijn", async () => {
    const begin = Date.now() - 60_000, maak = async (software: string) => (await call("POST", "/v1/admin/incidenten", beheer, { titel: "Proef", wat: "Iemand misbruikt een fout.", ontdektAt: begin, oefening: true, software })).json;
    const meld = (id: string, soort: string, extra: object = {}) => call("POST", `/v1/admin/incidenten/${id}/melding`, beheer, { soort, note: "Gemeld via het formulier.", ...extra });
    const voor = (i: any, soort: string) => i.meldingen.find((m: any) => m.soort === soort)?.voor;
    const lek = await maak("lek"); assert.equal(lek.software, "lek");
    assert.deepEqual(lek.meldingen.map((m: any) => m.soort), ["enisa", "klanten", "ap", "aanvulling", "herstel", "eindverslag"]);
    assert.deepEqual([voor(lek, "enisa"), voor(lek, "aanvulling"), voor(lek, "herstel"), voor(lek, "eindverslag")], [begin + 24 * UUR, begin + 72 * UUR, null, null]);
    assert.equal((await meld(lek.id, "eindverslag")).status, 409, "eerst het herstel"); assert.equal((await meld(lek.id, "herstel", { op: begin - 1 })).status, 400);
    assert.equal(voor((await meld(lek.id, "herstel", { op: begin + 1000 })).json, "eindverslag"), begin + 1000 + 14 * 24 * UUR);
    const weg = (await meld(lek.id, "enisa", { nodig: false })).json; assert.deepEqual(weg.meldingen.map((m: any) => m.soort), ["enisa", "klanten", "ap"], "niet nodig: dan vervalt de rest");
    const val = await maak("voorval"); assert.deepEqual(val.meldingen.map((m: any) => m.soort), ["enisa", "klanten", "ap", "aanvulling", "eindverslag"]);
    assert.equal(voor((await meld(val.id, "aanvulling", { op: begin + 5000 })).json, "eindverslag"), maandLater(begin + 5000));
    assert.equal(new Date(maandLater(Date.parse("2027-01-31T10:00:00Z"))).toISOString(), "2027-02-28T10:00:00.000Z"); assert.equal(new Date(maandLater(Date.parse("2026-12-15T10:00:00Z"))).toISOString(), "2027-01-15T10:00:00.000Z");
  });

  await t.test("alles af: pas dan gaat bestellen open, en dicht kan altijd", async () => {
    cfg.mollie.apiKey = "live_mollie";
    const id = (db.prepare("SELECT id FROM orders WHERE customer_id = ?").get(proef.id) as { id: string }).id;
    db.prepare("UPDATE orders SET paid_at = 1, status = 'cancelled' WHERE id = ?").run(id);
    db.prepare("UPDATE steps SET state = 'done' WHERE order_id = ?").run(id);
    db.prepare("INSERT INTO refunds (id, payment_id, order_id, amount, created_at) VALUES ('r', 'p', ?, '24.95', 1)").run(id);
    db.prepare("UPDATE orders SET mollie_payment_id = 'p' WHERE id = ?").run(id);
    db.prepare("INSERT OR REPLACE INTO payments (id,order_id,status,amount,updated_at) VALUES ('p',?,'paid','24.95',1)").run(id);
    const proefKlaar = async () => (await call("POST", "/v1/admin/gereed/punt/klantweg", eigenaar, { klaar: true, bewijs: "Zelf geprobeerd en gezien" })).status;
    for (const status of [null, "queued", "failed", "canceled", "pending"]) {
      db.prepare("UPDATE refunds SET status = ? WHERE id = 'r'").run(status);
      assert.equal(await proefKlaar(), 409);
    }
    db.prepare("UPDATE refunds SET status='refunded', amount='24.94' WHERE id='r'").run();
    assert.equal(await proefKlaar(), 409);
    db.prepare("UPDATE refunds SET amount='24.95',order_id='ander' WHERE id='r'").run();
    assert.equal(await proefKlaar(), 409);
    db.prepare("UPDATE refunds SET order_id=? WHERE id='r'").run(id);
    for (const s of SOORTEN) db.prepare("INSERT INTO legal_docs (kind, version, body, created_at) VALUES (?, 1, 'Een nagekeken tekst.', 1)").run(s);
    let laatste: any;
    for (const p of PUNTEN) {
      const r = await call("POST", `/v1/admin/gereed/punt/${p.id}`, eigenaar, { klaar: true, bewijs: "Zelf geprobeerd en gezien" });
      if (p.id === "hulp") { assert.equal(r.status, 409); assert.match(r.json.error, /eigen back-up/); } else { assert.equal(r.status, 200, `${p.id}: ${JSON.stringify(r.json)}`); laatste = r.json; }
    }
    assert.equal(laatste.klaar, 7);
    assert.equal((await call("POST", "/v1/admin/gereed/bestellen", eigenaar, { open: true, sure: true })).status, 409, "zeven is niet genoeg");
    // De back-up zelf is elders getest (dienst-backup); hier telt alleen dat hij er is.
    const hulp = PUNTEN.find((p) => p.id === "hulp")!, echt = hulp.feiten!;
    hulp.feiten = (ctx) => echt(ctx, { lastBackupAt: 1 } as never);
    t.after(() => { hulp.feiten = echt; });
    assert.equal((await call("POST", "/v1/admin/gereed/punt/hulp", eigenaar, { klaar: true, bewijs: "Kim logde in en deed de oefening" })).json.klaar, 8);
    assert.equal((await call("POST", "/v1/admin/gereed/bestellen", beheer, { open: true, sure: true })).status, 403);
    assert.equal((await call("POST", "/v1/admin/gereed/bestellen", eigenaar, { open: true })).status, 400);
    assert.equal((await call("POST", "/v1/admin/gereed/bestellen", eigenaar, { open: true, sure: true })).json.open, true);
    const info = (await call("GET", "/v1/info", "")).json;
    assert.deepEqual([info.bestellen, info.wie, info.wachtlijst], [true, "iedereen", null]);
    assert.equal((await bestel(anna.auth, "anna2.test")).status, 200);
    cfg.mollie.apiKey = "test_mollie";
    assert.equal((await bestel(anna.auth, "anna4.test")).status, 403, "met een proefsleutel blijft het dicht");
    cfg.mollie.apiKey = "live_mollie";
    assert.equal((await call("POST", "/v1/admin/gereed/bestellen", eigenaar, { open: false })).json.open, false);
    assert.equal((await bestel(anna.auth, "anna3.test")).status, 403);
  });
});
