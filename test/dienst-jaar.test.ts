/** Een jaar vast en de prijs bij gelijke vergoeding: wat het mag kosten, en een heel jaar van bestellen tot het maandbedrag daarna. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { klantConsole, klok, mollie, ZIN } from "./helpers/klantreis.js";
import { twoDiensten } from "./helpers/two-diensten.js";
import { toCents, vatSplit } from "../src/broker/bedrag.js";
import { getOrder, setSetting } from "../src/broker/db.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { laagste } from "../src/broker/prijs/jaar.js";
import { kostenJaar, kostenVan } from "../src/broker/prijs/kosten.js";
import { overVan } from "../src/broker/wederverkoop/vergoeding.js";

const excl = (incl: number) => vatSplit(incl, 21).excl;

test("wat een jaar vast en een andere kostprijs met de prijs doen", async (t) => {
  const d = await proefDienst({ HETZNER_TOKEN: "t" }), eigenaar = d.medewerker("eigenaar", "Eva").auth, beheer = d.medewerker("beheer", "Bea").auth;
  t.after(() => d.stop());
  const prijs = () => d.ok("GET", "/v1/admin/prijs", undefined, eigenaar), info = async () => (await d.ok("GET", "/v1/info")).bundles as any[];
  const pakket = (id: string) => d.ctx.cfg.bundles.find((b) => b.id === id)!, jaar = (b: unknown, wie = eigenaar) => d.api("PUT", "/v1/admin/prijs/jaar", b, wie);
  /** Wat wij over twaalf maanden overhouden: per maand betaald, en met een jaar vast. */
  const over = (id: string, perMaand: string) => { const b = pakket(id); return { los: (excl(toCents(b.monthly.value)) - kostenVan(d.ctx, b)!) * 12, vast: excl(toCents(perMaand) * 12) - kostenJaar(d.ctx, b)! }; };

  await t.test("het staat uit tot de eigenaar het aanzet en de voorwaarden het noemen", async () => {
    assert.ok((await info()).every((b) => !b.jaar)); assert.equal((await prijs()).jaar.aan, false);
    assert.doesNotMatch(voorbeeld(d.ctx, "voorwaarden"), /jaar vast/);
    assert.equal((await jaar({ aan: true }, beheer)).status, 403);
    assert.equal((await jaar({ aan: true })).json.jaar.voorwaarden, "mist"); assert.ok((await info()).every((b) => !b.jaar), "zonder de afspraak op papier ziet een klant niets");
    const tekst = voorbeeld(d.ctx, "voorwaarden"); assert.match(tekst, /niet tussentijds stoppen en je krijgt geen geld terug/); assert.match(tekst, /komen wij onze afspraken niet na, dan krijg je wel geld terug/);
    await d.ok("PUT", "/v1/admin/juridisch/voorwaarden", { body: tekst }, eigenaar);
    assert.ok((await info()).every((b) => b.jaar));
  });

  await t.test("de korting is precies wat wij besparen, nooit meer", async () => {
    const zonder = (await info()).find((b) => b.id === "klein").jaar;
    assert.equal(zonder.value, "17.56", "alleen elf betalingen minder"); assert.equal(zonder.totaal, "210.72");
    await d.ok("PUT", "/v1/admin/costs", { serversJaar: { cx23: "3,81" } }, beheer);
    for (const b of await info()) {
      const o = over(b.id, b.jaar.value); assert.ok(o.vast >= o.los, `${b.id}: ${o.vast} is minstens ${o.los}`); assert.ok(o.vast - o.los < 12, `${b.id}: niet meer dan de afronding`);
      assert.equal(toCents(b.jaar.totaal), toCents(b.jaar.value) * 12);
    }
    assert.equal((await info()).find((b) => b.id === "compleet").jaar.value, "26.65"); assert.equal(d.ctx.cfg.costs.servers.cx23, "5.99", "de prijs per maand blijft staan");
  });

  await t.test("zelf een prijs kiezen kan, maar niet onder de laagste; stijgen de kosten, dan stijgt hij mee", async () => {
    assert.match((await jaar({ prijzen: { compleet: "26,00" } })).json.error, /lager dan € 26,65/); assert.equal((await jaar({ prijzen: { compleet: "34.95" } })).status, 400); assert.equal((await jaar({ prijzen: { bestaatniet: "1" } })).status, 400);
    await d.ok("PUT", "/v1/admin/prijs/jaar", { prijzen: { compleet: "29,95" } }, eigenaar); assert.equal((await info()).find((b) => b.id === "compleet").jaar.value, "29.95");
    await d.ok("PUT", "/v1/admin/costs", { serversJaar: { cx23: "5.50" } }, beheer);
    const nu = (await info()).find((b) => b.id === "compleet").jaar.value; assert.ok(toCents(nu) > 2995, nu); assert.ok(over("compleet", nu).vast >= over("compleet", nu).los);
    await d.ok("PUT", "/v1/admin/costs", { serversJaar: { cx23: "" }, perBetaling: "0" }, beheer); assert.ok((await info()).every((b) => !b.jaar), "scheelt het ons niets, dan is er geen korting");
    assert.equal(laagste(d.ctx, pakket("compleet"), "10.00"), null, "met verlies geven we geen korting");
    const uit = await d.ok("PUT", "/v1/admin/prijs/jaar", { aan: false, prijzen: { compleet: "" } }, eigenaar); assert.equal(uit.jaar.aan, false);
  });

  await t.test("goedkoper inkopen: het beheer zegt welke prijs bij dezelfde vergoeding hoort", async () => {
    const stand = async (id: string) => { const b = (await prijs()).bundels.find((x: any) => x.id === id); return [b.prijs, b.passend, b.vergoeding]; };
    assert.deepEqual(await stand("klein"), ["17.95", "17.95", "4.13"]);
    await d.ok("PUT", "/v1/admin/costs", { servers: { cx23: "4.49" } }, beheer);
    assert.deepEqual(await stand("klein"), ["17.95", "16.13", "4.13"]); assert.equal(pakket("klein").monthly.value, "17.95", "er verandert niets vanzelf");
    const neem = (b: unknown, wie = eigenaar) => d.api("POST", "/v1/admin/prijs/pakket/klein/overnemen", b, wie);
    assert.equal((await neem({ prijs: "16.13" }, beheer)).status, 403); assert.equal((await neem({ prijs: "15.00" })).status, 409);
    assert.equal((await neem({ prijs: "16.13" })).status, 200); assert.deepEqual(await stand("klein"), ["16.13", "16.13", "4.13"]); assert.equal((await neem({ prijs: "16.13" })).status, 409);
    // Kiest hij zelf een prijs, dan is de vergoeding die daarbij hoort de nieuwe vaste.
    await d.ok("PUT", "/v1/admin/bundles/klein", { monthly: { value: "18.15" } }, beheer); assert.deepEqual(await stand("klein"), ["18.15", "18.15", "5.80"]);
    // Alleen de omschrijving wijzigen laat de vergoeding staan.
    await d.ok("PUT", "/v1/admin/costs", { servers: { cx23: "5.49" } }, beheer); await d.ok("PUT", "/v1/admin/bundles/klein", { description: "Voor één mens." }, beheer); assert.deepEqual(await stand("klein"), ["18.15", "19.36", "5.80"]);
  });
});

test("een jaar vast: één keer betalen, niet tussentijds stoppen, en daarna per maand", { timeout: 180_000 }, async (t) => {
  klok.aan(); klok.naar("2027-02-28");
  const w = await twoDiensten(), { A } = w, m = mollie(w), c = await klantConsole(), ctx = A.broker.ctx;
  t.after(async () => { await c.stop(); await w.close(); klok.uit(); });
  const op = async (dag: string) => { klok.naar(dag); await A.broker.runLoop(); await A.broker.idle(); await c.open(); };
  const stand = () => c.ok("GET", "/api/dienst/billing"), KLANT = "klant@elders.test";
  const inloggen = async () => { await c.ok("POST", "/api/dienst/login", { email: KLANT }); await c.ok("POST", "/api/dienst/verify", { code: await w.code(A, KLANT) }); };
  // Servers die een jaar vooruit goedkoper zijn, en voorwaarden waar het in staat.
  for (const k of Object.keys(ctx.cfg.costs.servers)) ctx.cfg.costs.servers[k] = "3.00";
  ctx.cfg.costs.scalewayServerMonthly = "1.00"; ctx.cfg.costs.serversJaar = Object.fromEntries(Object.keys(ctx.cfg.costs.servers).map((k) => [k, "2.00"]));
  setSetting(ctx.db, "jaar_vast", { aan: true, prijzen: {} });
  ctx.db.prepare("INSERT INTO legal_docs (kind, version, body, created_at) VALUES ('voorwaarden', 1, ?, 1)").run(voorbeeld(ctx, "voorwaarden"));
  await c.ok("POST", "/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: KLANT, passphrase: ZIN });
  await c.ok("POST", "/api/key/later"); await c.ok("POST", "/api/dienst/select", { url: A.PUBLIC }); await inloggen();
  const compleet = (await c.ok("GET", `/api/aanbieder/brand?url=${encodeURIComponent(A.PUBLIC)}`)).bundles.find((b: any) => b.id === "compleet"), { value: perMaand, totaal } = compleet.jaar, maand = compleet.monthly.value;
  const id = (await c.ok("POST", "/api/dienst/order", { bundle: "compleet", termijn: "jaar", mode: "own", acceptTerms: true })).orderId as string;

  await t.test("de eerste betaling is het hele jaar, ook na een afgebroken poging", async () => {
    assert.equal(m.laatste(id).amount.value, totaal); await m.rondAf(id, "canceled");
    await c.ok("POST", "/api/dienst/betalen"); assert.equal(m.laatste(id).amount.value, totaal); await m.rondAf(id);
    await w.until("alles staat klaar", async () => (await c.ok("GET", "/api/dienst/status")).status === "ready");
    const b = await stand();
    assert.deepEqual(b.jaar, { tot: "2028-02-28", perMaand, totaal }); assert.equal(b.nextPaymentDate, "2028-02-28"); assert.equal(b.bundle.monthly.value, maand);
    assert.equal(b.verdeling.totaal, totaal); assert.deepEqual([m.lopend()[0].amount.value, m.lopend()[0].startDate], [maand, "2028-02-28"]);
    const f = (await c.ok("GET", `/api/dienst/invoice?id=${b.payments[0].invoiceId}`)).html as string; assert.match(f, /28 februari 2027 – 27 februari 2028/); assert.match(f, /Waar je geld heen gaat/);
    // Wat wij overhouden telt over twaalf maanden: evenveel als bij losse maanden.
    const o = getOrder(ctx.db, id)!, plek = ctx.cfg.bundles.find((x) => x.id === "compleet")!, los = (excl(toCents(maand)) - kostenVan(ctx, plek)!) * 12, vast = overVan(ctx, m.laatste(id).id)!;
    assert.ok(vast >= los && vast - los < 12, `${vast} tegen ${los}`); assert.equal(o.amount, maand);
  });

  await t.test("dat jaar wordt er niets afgeschreven en ligt het pakket vast", async () => {
    for (const dag of ["2027-03-28", "2027-08-28", "2027-12-28"]) { await op(dag); assert.deepEqual(await m.incasso(), []); }
    await inloggen();
    for (const [pad, body] of [["bundle", { bundle: "ruim" }], ["users", { count: 1 }], ["opslag", { gb: 100 }]] as const) assert.match((await c.doe("POST", `/api/dienst/${pad}`, body)).json.error, /jaar vast tot 28 februari 2028/, pad);
    assert.equal(getOrder(ctx.db, id)!.amount, maand);
  });

  await t.test("opzeggen kan, maar het loopt door tot het einde van het jaar en er gaat niets terug", async () => {
    A.smtp.mails.splice(0);
    await c.ok("POST", "/api/dienst/cancel"); let b = await stand();
    assert.deepEqual([b.status, m.lopend().length, m.terug().length], ["cancelled", 0, 0]); assert.equal(getOrder(ctx.db, id)!.ends_at, "2028-02-28");
    await c.ok("POST", "/api/dienst/resume"); b = await stand(); assert.deepEqual([b.status, b.nextPaymentDate], ["ready", "2028-02-28"]);
  });

  await t.test("ruim voor het einde hoort de klant wat er daarna gebeurt, één keer", async () => {
    const berichten = async () => (await c.ok("GET", "/api/dienst/announcements")).announcements.filter((a: any) => /jaar loopt af/.test(a.title));
    await op("2028-01-10"); assert.equal((await berichten()).length, 0);
    await op("2028-01-15"); await op("2028-01-16"); const l = await berichten(); assert.equal(l.length, 1); assert.match(l[0].title, /28 februari 2028/); assert.match(l[0].body, new RegExp(`€ ${maand.replace(".", ",")} per maand`));
    await op("2028-02-28"); assert.equal((await m.incasso()).length, 1);
    const b = await stand(); assert.equal(b.jaar, undefined); assert.deepEqual([b.payments[0].amount.value, b.nextPaymentDate], [maand, "2028-03-28"]);
    await c.ok("POST", "/api/dienst/cancel"); assert.equal(getOrder(ctx.db, id)!.ends_at, "2028-03-28", "vanaf nu per maand opzegbaar");
  });
});

test("binnen de bedenktijd gaat het hele jaar terug", { timeout: 60_000 }, async (t) => {
  klok.aan(); const w = await twoDiensten(), { A } = w, m = mollie(w), ctx = A.broker.ctx; t.after(async () => { await w.close(); klok.uit(); });
  const token = await w.login(A, "spijt@elders.test"), bestel = (extra: object) => w.api(A, "POST", "/v1/orders", { bundle: "compleet", domain: { mode: "sub", name: "spijt" }, acceptTerms: true, ...extra }, token);
  assert.equal((await bestel({ termijn: "jaar" })).status, 409, "staat het uit, dan kan het ook niet via een omweg");
  const id = (await bestel({})).json.orderId as string;
  ctx.db.prepare("INSERT INTO prijs_jaar (order_id, per_maand, cents) VALUES (?, 3000, 36000)").run(id);
  await w.api(A, "POST", `/v1/orders/${id}/betalen`, {}, token); m.laatste(id).amount.value = "360.00"; await m.rondAf(id);
  const r = await w.api(A, "POST", `/v1/orders/${id}/herroepen`, { naam: "S. Pijt" }, token); assert.ok(r.status < 300, r.text);
  await A.broker.runLoop(); await A.broker.idle();
  assert.deepEqual(m.terug(), ["360.00"]);
});
