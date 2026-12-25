/** Wederverkopers: alleen eigen klanten, geen enkele gewone beheerroute, en een aandeel dat per maand klopt. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { proefDienst } from "./helpers/dienst.js";
import { bewaar, koppel, koppelViaCode, vanOrder } from "../src/broker/wederverkoop/kern.js";
import { afrekening } from "../src/broker/wederverkoop/afrekening.js";

type Dienst = Awaited<ReturnType<typeof proefDienst>>;
/** Een wederverkoper met een ingelogde medewerker en de gegeven klanten. */
function maak(d: Dienst, naam: string, orders: string[], b: object = {}) {
  const w = bewaar(d.db, { naam, aandeel: 20, ...b }), s = d.medewerker("wederverkoper", naam.replace(/\W/g, ""));
  d.db.prepare("INSERT INTO wederverkoper_staff (staff_id, wederverkoper_id) VALUES (?, ?)").run(s.id, w.id);
  for (const o of orders) koppel(d.db, o, w.id);
  return { ...w, auth: s.auth, staff: s.id };
}

test("een wederverkoper komt op geen enkele gewone beheerroute", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const k = d.klant("a"), w = maak(d, "Noord IT", [k.order]);
  // Alle beheerroutes uit de code zelf, zodat een nieuwe route hier vanzelf bij hoort.
  const bron = fs.readdirSync("src/broker", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(`src/broker/${f}`, "utf8")).join("\n");
  const routes = [...bron.matchAll(/app\.(get|post|put|patch|delete)(?:<.*?>)?\("(\/v1\/admin\/[^"]+)"/g)].map((m) => [m[1].toUpperCase(), m[2]] as const)
    .filter(([, p]) => !/^\/v1\/admin\/(auth|me|eigen)(\/|$)/.test(p));
  assert.ok(routes.length > 60, `${routes.length} routes gevonden`);
  for (const [method, p] of routes) {
    const r = await d.api(method, p.replace(/:id/g, k.order).replace(/:\w+/g, "x"), method === "GET" ? undefined : {}, w.auth);
    assert.equal(r.status, 403, `${method} ${p} → ${r.status}`);
  }
  assert.equal((await d.ok("GET", "/v1/admin/eigen", undefined, w.auth)).clouds.length, 1);
  assert.equal((await d.api("GET", "/v1/admin/eigen", undefined, d.medewerker("eigenaar", "Eva").auth)).status, 403);
});

test("alleen eigen klanten en vragen; doorzetten en uitzetten", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const a = d.klant("a"), b = d.klant("b"), los = d.klant("los"), eigenaar = d.medewerker("eigenaar", "Eva");
  const noord = maak(d, "Noord IT", [a.order], { email: "hulp@noord.test", telefoon: "010 1234567" }), zuid = maak(d, "Zuid IT", [b.order]);
  const stel = (k: { auth: string }, subject: string) => d.ok("POST", "/v1/tickets", { subject, message: "Help" }, k.auth);
  const va = await stel(a, "Vraag van a"), vb = await stel(b, "Vraag van b"); await stel(los, "Vraag van los");

  const r = await d.api("GET", "/v1/admin/eigen", undefined, noord.auth);
  assert.deepEqual(r.json.clouds.map((c: any) => c.domain), ["a.test"]);
  assert.equal(r.json.openVragen, 1);
  assert.doesNotMatch(r.text, /b\.test|los\.test|marge|groep/);
  assert.deepEqual((await d.ok("GET", "/v1/admin/eigen/vragen", undefined, noord.auth)).vragen.map((x: any) => x.id), [va.id]);
  for (const [m, p] of [["GET", `/klant/${b.order}`], ["GET", `/vragen/${vb.id}`], ["POST", `/vragen/${vb.id}/berichten`], ["POST", `/vragen/${vb.id}/doorzetten`]]) assert.equal((await d.api(m, `/v1/admin/eigen${p}`, m === "POST" ? { message: "x" } : undefined, noord.auth)).status, 404, p);

  // De melding ging naar de juiste mensen; de klant ziet de naam van zijn wederverkoper.
  assert.deepEqual(d.mails.filter((m) => /Vraag van a/.test(m.subject)).map((m) => m.to), ["noordit@dienst.test"]);
  assert.deepEqual(d.mails.filter((m) => /Vraag van los/.test(m.subject)).map((m) => m.to), ["eva@dienst.test"]);
  assert.equal((await d.ok("GET", "/v1/tickets", undefined, a.auth)).hulp.contact.email, "hulp@noord.test");
  assert.equal((await d.ok("GET", "/v1/tickets", undefined, los.auth)).hulp.contact, null);
  await d.ok("POST", `/v1/admin/eigen/vragen/${va.id}/berichten`, { message: "Zo doe je dat" }, noord.auth);
  assert.match(JSON.stringify(await d.ok("GET", `/v1/tickets/${va.id}`, undefined, a.auth)), /NoordIT \(Noord IT\)/);

  // Berichten gaan nooit verder dan de eigen klanten, wat er ook wordt meegestuurd.
  await d.ok("POST", "/v1/admin/eigen/berichten", { title: "Hallo", body: "Tekst", orderIds: [b.order], audience: "all", openbaar: true }, noord.auth);
  const ziet = async (k: { auth: string }) => (await d.ok("GET", "/v1/announcements", undefined, k.auth)).announcements;
  assert.match((await ziet(a))[0].body, /Tekst\n\nNoord IT/); assert.equal((await ziet(b)).length, 0); assert.equal((await ziet(los)).length, 0);
  const bericht = (await d.ok("GET", "/v1/admin/eigen/berichten", undefined, noord.auth)).berichten[0];
  assert.equal((await d.api("POST", `/v1/admin/eigen/berichten/${bericht.id}/einde`, {}, zuid.auth)).status, 404);

  await d.ok("POST", `/v1/admin/eigen/vragen/${va.id}/doorzetten`, {}, noord.auth);
  assert.equal((await d.api("GET", `/v1/admin/eigen/vragen/${va.id}`, undefined, noord.auth)).status, 404);

  // Uit: meteen dicht. Een medewerker krijgt niet via een omweg een gewone rol.
  assert.equal((await d.api("PATCH", `/v1/admin/staff/${noord.staff}`, { role: "beheer" }, eigenaar.auth)).status, 409);
  assert.equal((await d.api("POST", "/v1/admin/staff", { email: "x@y.test", role: "wederverkoper" }, eigenaar.auth)).status, 400);
  await d.ok("PUT", `/v1/admin/wederverkopers/${noord.id}`, { actief: false }, eigenaar.auth);
  assert.equal((await d.api("GET", "/v1/admin/eigen", undefined, noord.auth)).status, 403);
  assert.equal((await d.ok("GET", "/v1/tickets", undefined, a.auth)).hulp.contact, null);
});

test("uitnodiging: eigen naam, de Dienst blijft zichtbaar, en de klant hoort daarna bij de wederverkoper", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const k = d.klant("nieuw"), w = maak(d, "Noord <IT>", []), ander = maak(d, "Zuid IT", []);
  const { invite } = await d.ok("POST", "/v1/admin/eigen/uitnodigingen", { label: "Bakker", maxUses: 1 }, w.auth);
  const v = await d.ok("GET", `/v1/invite/${invite.code}`);
  assert.equal(v.brand.name, "Noord <IT>"); assert.ok(v.brand.leverancier);
  const p = (await d.api("GET", `/uitnodiging/${invite.code}`)).text;
  assert.match(p, /uitgenodigd door Noord &lt;IT&gt;/); assert.match(p, /Je abonnement sluit je bij/);
  koppelViaCode(d.db, k.order, invite.code);
  assert.equal(vanOrder(d.db, k.order)!.id, w.id);
  assert.equal((await d.api("DELETE", `/v1/admin/eigen/uitnodigingen/${invite.code}`, undefined, ander.auth)).status, 404);
  bewaar(d.db, { actief: false }, w.id);
  assert.equal((await d.ok("GET", `/v1/invite/${invite.code}`)).valid, false);
  bewaar(d.db, { actief: true }, w.id);
  assert.equal((await d.ok("GET", `/v1/invite/${invite.code}`)).valid, true);
  await d.ok("DELETE", `/v1/admin/eigen/uitnodigingen/${invite.code}`, undefined, w.auth);
  assert.equal((await d.ok("GET", `/v1/invite/${invite.code}`)).valid, false);
});

test("een oude afspraak over de omzet: alleen eigen tijd, terugbetalingen eraf, en een oude maand verandert niet", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const op = (s: string) => Date.parse(`${s}T12:00:00Z`), nu = op("2026-05-10");
  const k = d.klant("a"), eigenaar = d.medewerker("eigenaar", "Eva"), w = maak(d, "Noord IT", []), zuid = maak(d, "Zuid IT", []);
  d.db.prepare("DELETE FROM wederverkoper_aandeel").run();
  for (const [vanaf, procent] of [["2026-01", 20], ["2026-04", 30]]) d.db.prepare("INSERT INTO wederverkoper_aandeel (wederverkoper_id, vanaf, procent) VALUES (?, ?, ?)").run(w.id, vanaf, procent);
  d.db.prepare("INSERT INTO wederverkoper_aandeel (wederverkoper_id, vanaf, procent) VALUES (?, '2026-01', 10)").run(zuid.id);
  koppel(d.db, k.order, w.id, op("2026-02-15")); koppel(d.db, k.order, zuid.id, op("2026-05-01"));
  const betaal = (id: string, dag: string, status = "paid") => d.db.prepare("INSERT INTO payments (id, order_id, status, amount, updated_at, kind, created_at, paid_at) VALUES (?, ?, ?, '121.00', ?, 'recurring', ?, ?)").run(id, k.order, status, op(dag), op(dag), op(dag));
  betaal("tr_1", "2026-02-01"); betaal("tr_2", "2026-03-01"); betaal("tr_3", "2026-04-01", "charged_back"); betaal("tr_4", "2026-05-02");
  d.db.prepare("INSERT INTO refunds (id, payment_id, order_id, amount, status, created_at) VALUES ('re_1', 'tr_2', ?, '60.50', 'refunded', ?), ('re_2', 'tr_2', ?, '60.50', 'failed', ?)").run(k.order, op("2026-04-20"), k.order, op("2026-04-20"));
  d.db.prepare("INSERT INTO events (order_id, kind, detail, at) VALUES (?, 'chargeback', '{\"id\":\"tr_3\"}', ?)").run(k.order, op("2026-05-05"));

  const van = (x: typeof w) => { const a = afrekening(d.ctx, x, nu); return { open: a.open, per: Object.fromEntries(a.maanden.map((m) => [m.maand, m.deel])) }; };
  // Maart 20% van 100; april 30% van 100 min 20% van 50; mei min 30% van 100 (teruggeboekt, betaling was van april).
  assert.deepEqual(van(w), { open: "40.00", per: { "2026-05": "-30.00", "2026-04": "20.00", "2026-03": "20.00" } });
  assert.deepEqual(van(zuid).per, { "2026-05": "10.00" });

  const pad = `/v1/admin/wederverkopers/${w.id}`;
  await d.ok("POST", `${pad}/uitbetaald`, { maand: "2026-03", kenmerk: "F1" }, eigenaar.auth);
  assert.equal((await d.api("POST", `${pad}/uitbetaald`, { maand: "2026-03" }, eigenaar.auth)).status, 409);
  assert.equal((await d.api("POST", `${pad}/uitbetaald`, { maand: "2031-01" }, eigenaar.auth)).status, 400);
  assert.equal(van(w).open, "20.00");
  const c = await d.api("GET", `${pad}/afrekening/2026-04`, undefined, eigenaar.auth);
  assert.match(c.text, /2026-04-01;a\.test;betaling;100,00;;30;30,00\r\n/); assert.match(c.text, /terugbetaald;-50,00;;20;-10,00/);
  assert.equal((await d.api("GET", "/v1/admin/eigen/afrekening/2026-04", undefined, zuid.auth)).text.split("\r\n").length, 2, "Zuid ziet de regels van Noord niet");
  assert.equal((await d.ok("GET", pad, undefined, d.medewerker("beheer", "Bo").auth)).afrekening, undefined);

  // Een nieuw percentage telt pas vanaf de volgende maand.
  const n = bewaar(d.db, { naam: "Nieuw", aandeel: 10 }); bewaar(d.db, { aandeel: "12,5" }, n.id);
  const kaart = await d.ok("GET", `/v1/admin/wederverkopers/${n.id}`, undefined, eigenaar.auth);
  assert.deepEqual([kaart.aandeel, kaart.aandeelStraks], [10, 12.5]);
  assert.equal((await d.api("PUT", `/v1/admin/wederverkopers/${n.id}`, { aandeel: "" }, eigenaar.auth)).status, 400);
});
