/** De werkplek van een aanbieder: alle clouds met wat aandacht vraagt, klantgroepen, notities, hulpvragen verdelen, het oordeel van een klant en de openbare storingspagina. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cloudsView } from "../src/broker/werkplek/clouds.js";
import { hulpCijfers } from "../src/broker/werkplek/hulp.js";
import { proefDienst } from "./helpers/dienst.js";
import { telDag } from "../src/broker/werkplek/dagen.js";

const DAG = 86400_000;

test("alle clouds: cijfers, redenen en rechten", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const now = Date.now(), eigenaar = d.medewerker("eigenaar", "Eva"), support = d.medewerker("support", "Sam");
  const goed = d.klant("goed"), vol = d.klant("vol", { paidAt: now - 90 * DAG }), stil = d.klant("stil"), nooit = d.klant("nooit", { paidAt: now - 10 * DAG }), nieuw = d.klant("nieuw");
  d.klant("weg", { status: "cancelled" });
  const meld = (k: { order: string; cloud: string }, body: object) => d.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, version: "1.150", storageUsedBytes: 20e9, users: 2, ...body }, k.cloud);
  await meld(goed, {}); await meld(goed, {});
  await meld(vol, { storageUsedBytes: 95e9, version: "1.140" });
  await meld(stil, {});
  d.db.prepare("UPDATE health SET reported_at = ? WHERE order_id = ?").run(now - 7 * 3600_000, stil.order);
  telDag(d.ctx, vol.order, { healthy: true, version: "1.140", storageUsedBytes: 1 }, now - 25 * DAG);

  const r = await d.ok("GET", "/v1/admin/clouds", undefined, eigenaar.auth);
  const van = (id: string) => r.clouds.find((c: any) => c.id === id);
  assert.equal(r.clouds.length, 5, "opgezegde clouds tellen niet mee");
  assert.deepEqual(van(goed.order).redenen, []);
  assert.equal(van(goed.order).gezondPct, 100);
  assert.deepEqual(van(vol.order).redenen.map((x: any) => x.id), ["vol", "achter"]);
  assert.equal(van(vol.order).stilleDagen, 24, "tussen de twee meldingen kwam er niets");
  assert.deepEqual(van(stil.order).redenen.map((x: any) => x.id), ["stil"]);
  assert.equal(van(stil.order).gezond, false);
  assert.deepEqual(van(nooit.order).redenen.map((x: any) => x.id), ["nooit"]);
  assert.deepEqual(van(nieuw.order).redenen, [], "wie net betaalde, krijgt een week de tijd");
  assert.equal(r.samen.aandacht, 3); assert.equal(r.samen.vertrek, 2);
  assert.deepEqual(r.versies, [{ versie: "1.150", aantal: 2 }, { versie: "1.140", aantal: 1 }]);
  assert.equal(r.groei.perMaand, "144.42"); // 5 × € 34,95, min 21% btw
  assert.equal(r.groei.maanden.reduce((n: number, m: any) => n + m.nieuw, 0), 6, "ook wie later opzegde, was ooit nieuw");
  assert.equal(r.groei.maanden.find((m: any) => m.maand === new Date(now - 90 * DAG).toISOString().slice(0, 7)).nieuw, 1);
  assert.ok(van(goed.order).marge);

  // Support ziet de techniek, geen geld.
  const s = await d.ok("GET", "/v1/admin/clouds", undefined, support.auth);
  assert.equal(s.groei, undefined); assert.equal(s.samen.marge, undefined); assert.equal(s.clouds[0].marge, undefined); assert.equal(s.clouds[0].prijs, undefined);
  assert.equal((await d.api("GET", "/v1/admin/clouds", undefined, goed.auth)).status, 401);

  // Eén slechte melding op duizend is geen 100%.
  for (let i = 0; i < 1999; i++) telDag(d.ctx, nieuw.order, { healthy: i > 0, version: "1.150", storageUsedBytes: 1e9 });
  assert.equal(cloudsView(d.ctx, null).clouds.find((c) => c.id === nieuw.order)!.gezondPct, 99.9);
});

test("klantgroepen, een bericht aan een groep, en notities", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const beheer = d.medewerker("beheer", "Bo"), support = d.medewerker("support", "Sam"), geld = d.medewerker("financien", "Fee");
  const a = d.klant("a"), b = d.klant("b"), c = d.klant("c");
  assert.equal((await d.api("POST", "/v1/admin/klantgroepen", { naam: "Clubs" }, support.auth)).status, 403);
  const { id: clubs } = await d.ok("POST", "/v1/admin/klantgroepen", { naam: "Clubs" }, beheer.auth);
  assert.equal((await d.api("POST", "/v1/admin/klantgroepen", { naam: "clubs" }, beheer.auth)).status, 409);
  const { id: zaak } = await d.ok("POST", "/v1/admin/klantgroepen", { naam: "Bedrijven" }, beheer.auth);
  assert.equal((await d.api("POST", "/v1/admin/announcements", { title: "T", body: "B", groepId: clubs }, beheer.auth)).status, 400, "een lege groep is niet iedereen");
  await d.ok("POST", "/v1/admin/clouds/groep", { groepId: clubs, orderIds: [a.order, b.order] }, beheer.auth);
  await d.ok("POST", "/v1/admin/clouds/groep", { groepId: zaak, orderIds: [b.order] }, beheer.auth);
  assert.equal((await d.api("POST", "/v1/admin/clouds/groep", { groepId: clubs, orderIds: ["bestaat-niet"] }, beheer.auth)).status, 404);
  const groepen = (await d.ok("GET", "/v1/admin/clouds", undefined, beheer.auth)).groepen;
  assert.deepEqual(groepen.map((g: any) => [g.naam, g.clouds]), [["Bedrijven", 1], ["Clubs", 1]], "een cloud zit in één groep");

  await d.ok("POST", "/v1/admin/announcements", { title: "Voor clubs", body: "Hoi", groepId: clubs }, beheer.auth);
  const ziet = async (k: { auth: string }) => (await d.ok("GET", "/v1/announcements", undefined, k.auth)).announcements.map((x: any) => x.title);
  assert.deepEqual([await ziet(a), await ziet(b), await ziet(c)], [["Voor clubs"], [], []]);
  await d.ok("DELETE", `/v1/admin/klantgroepen/${clubs}`, undefined, beheer.auth);
  assert.equal((await d.ok("GET", `/v1/admin/clouds/${a.order}/werk`, undefined, support.auth)).groep, null);

  await d.ok("POST", `/v1/admin/klanten/${a.id}/notities`, { body: "Belt liever 's avonds" }, support.auth);
  assert.equal((await d.api("POST", `/v1/admin/klanten/${a.id}/notities`, { body: "x" }, geld.auth)).status, 403);
  const [n] = (await d.ok("GET", `/v1/admin/clouds/${a.order}/werk`, undefined, beheer.auth)).notities;
  assert.deepEqual([n.body, n.door], ["Belt liever 's avonds", "Sam"]);
  assert.equal((await d.api("DELETE", `/v1/admin/klanten/${a.id}/notities/${n.id}`, undefined, beheer.auth)).status, 403, "niet de notitie van een ander");
  assert.deepEqual((await d.ok("DELETE", `/v1/admin/klanten/${a.id}/notities/${n.id}`, undefined, support.auth)).notities, []);
});

test("hulpvragen: verdelen, notities die de klant niet ziet, vaste antwoorden en het oordeel", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const sam = d.medewerker("support", "Sam"), bo = d.medewerker("beheer", "Bo"), geld = d.medewerker("financien", "Fee"), k = d.klant("a");
  const vraag = await d.ok("POST", "/v1/tickets", { subject: "Mail doet het niet", message: "Help", orderId: k.order }, k.auth), pad = `/v1/admin/tickets/${vraag.id}`;
  for (const [q, aantal] of [["mail dóét", 1], ["%", 0]] as const) assert.equal((await d.ok("GET", `/v1/admin/tickets?q=${encodeURIComponent(q)}`, undefined, sam.auth)).tickets.length, aantal, q);
  assert.equal((await d.api("PUT", `${pad}/werk`, { van: geld.id }, bo.auth)).status, 400, "financiën beantwoordt geen vragen");
  assert.equal((await d.api("PUT", `${pad}/werk`, { voorrang: "nu" }, bo.auth)).status, 400);
  await d.ok("PUT", `${pad}/werk`, { voorrang: "hoog" }, bo.auth);
  await d.ok("POST", `${pad}/notities`, { body: "Ligt aan zijn router" }, bo.auth);
  const { id } = await d.ok("POST", "/v1/admin/antwoorden", { titel: "Router", tekst: "Zet je router uit en aan." }, sam.auth).then((r) => r.antwoorden[0]);
  await d.ok("PUT", `/v1/admin/antwoorden/${id}`, { titel: "Router", tekst: "Zet je router even uit." }, sam.auth);

  // Wie antwoordt, pakt de vraag op; de voorrang blijft staan.
  await d.ok("POST", `${pad}/messages`, { message: "Zet je router even uit.", close: true }, sam.auth);
  const w = await d.ok("GET", `${pad}/werk`, undefined, bo.auth);
  assert.deepEqual([w.van.naam, w.voorrang, w.uiterlijk, w.notities.length], ["Sam", "hoog", null, 1]);
  await d.ok("POST", `${pad}/messages`, { message: "Nog iets?" }, bo.auth);
  assert.equal((await d.ok("GET", `${pad}/werk`, undefined, bo.auth)).van.naam, "Sam", "een tweede antwoord neemt hem niet over");
  assert.doesNotMatch((await d.api("GET", `/v1/tickets/${vraag.id}`, undefined, k.auth)).text, /router"|Ligt aan|voorrang/, "de klant ziet geen notities");

  // De link staat alleen in de mail bij het sluiten. Openen telt niet, de knop wel.
  const link = /http\S+\/oordeel\/\S+/.exec(d.mails.find((m) => /goed geholpen/.test(m.text))!.text)![0].slice(d.url.length);
  assert.equal(d.mails.filter((m) => /\/oordeel\//.test(m.text)).length, 1);
  assert.match((await d.api("GET", link)).text, /Ben je goed geholpen/);
  assert.equal(hulpCijfers(d.ctx).oordelen, 0);
  assert.equal((await d.api("POST", link.replace(/.$/, (c) => (c === "0" ? "1" : "0")), { oordeel: "goed" })).status, 404);
  assert.equal((await d.api("POST", link, { oordeel: "slecht" })).status, 200);
  const c = (await d.ok("GET", "/v1/admin/hulp", undefined, sam.auth)).cijfers;
  assert.deepEqual([c.vragen, c.beantwoord, c.opTijdPct, c.oordelen, c.goedPct], [1, 1, 100, 1, 0]);
  assert.ok(cloudsView(d.ctx, null).clouds[0].redenen.some((r) => r.id === "ontevreden"));

  // Vertrekt de medewerker, dan is de vraag weer van niemand.
  d.db.prepare("DELETE FROM staff WHERE id = ?").run(sam.id);
  assert.equal((await d.ok("GET", `${pad}/werk`, undefined, bo.auth)).van, null);
});

test("storingspagina: staat uit tot je hem aanzet, en toont alleen wat voor iedereen bedoeld is", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const bo = d.medewerker("beheer", "Bo"), k = d.klant("a");
  const plaats = (title: string, x: object) => d.ok("POST", "/v1/admin/announcements", { title, body: "<b>Uitleg</b>", severity: "storing", openbaar: true, ...x }, bo.auth);
  const { announcement } = await plaats("Mail ligt eruit", {});
  await plaats("Alleen voor a", { orderIds: [k.order] });
  await plaats("Nieuwtje", { severity: "info" });
  await plaats("Niet openbaar", { openbaar: false });
  await plaats("Straks onderhoud", { severity: "onderhoud", startsAt: Date.now() + DAG });
  assert.equal((await d.api("GET", "/storingen")).status, 404);
  await d.ok("PUT", "/v1/admin/storingspagina", { aan: true }, bo.auth);
  const p = await d.api("GET", "/storingen");
  assert.match(p.text, /Er is nu een storing[\s\S]*Mail ligt eruit[\s\S]*Gepland onderhoud[\s\S]*Straks onderhoud/);
  assert.match(p.text, /&lt;b&gt;Uitleg/);
  assert.doesNotMatch(p.text, /Alleen voor a|Nieuwtje|Niet openbaar|klant\.test/);
  assert.match(p.headers.get("content-security-policy")!, /default-src 'none'/);
  await d.ok("POST", `/v1/admin/announcements/${announcement.id}/end`, {}, bo.auth);
  assert.match((await d.api("GET", "/storingen")).text, /geen storingen bekend[\s\S]*De laatste drie maanden[\s\S]*Mail ligt eruit/);
  const en = await (await fetch(`${d.url}/storingen`, { headers: { "accept-language": "en" } })).text();
  assert.match(en, /There are no known outages/); assert.match(en, /Mail ligt eruit/);
});
