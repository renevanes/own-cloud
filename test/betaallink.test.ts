/** Facturen online laten betalen, tegen een nagebootste Mollie (docs.mollie.com, Payment links API). */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "betaallink-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MOLLIE } = await import("../src/koppelingen/betalen.js");
const { betaalRonde } = await import("../src/geld/betaallink.js");

interface Nep { id: string; mode: string; description: string; amount: { value: string; currency: string }; archived: boolean; paidAt: string | null }
const links = new Map<string, Nep>(), eens = new Map<string, string>(), gevraagd: string[] = []; let stuk = 0, bijStop: (() => void) | null = null;
const nep = http.createServer((req, res) => {
  let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => {
    const u = new URL(req.url!, "http://x"), id = u.pathname.split("/")[3], geef = (l: Nep, code = 200) => res.writeHead(code, { "content-type": "application/hal+json" }).end(JSON.stringify({ resource: "payment-link", ...l, _links: { paymentLink: { href: `https://paymentlink.mollie.com/payment/${l.id}/`, type: "text/html" } } }));
    gevraagd.push(`${req.method} ${u.pathname}`);
    if (req.headers.authorization !== "Bearer live_goed") return res.writeHead(401).end('{"status":401,"title":"Unauthorized Request"}');
    if (stuk) return res.writeHead(stuk).end(JSON.stringify({ status: stuk, detail: "The amount is lower than the minimum" }));
    if (req.method === "POST") {
      const sleutel = String(req.headers["idempotency-key"]), al = eens.get(sleutel); if (al) return geef(links.get(al)!, 201);
      const l = { id: `pl_${links.size + 1}`, mode: "live", archived: false, paidAt: null, ...JSON.parse(body) } as Nep; links.set(l.id, l); eens.set(sleutel, l.id); return geef(l, 201);
    }
    if (!id) return res.end('{"count":0,"_embedded":{"payment_links":[]}}');
    const l = links.get(id); if (!l) return res.writeHead(404).end('{"status":404,"detail":"No payment link exists"}');
    if (req.method === "PATCH") { bijStop?.(); Object.assign(l, JSON.parse(body)); } geef(l);
  });
});
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, code = 200, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json(); };
const koppel = (velden: object, dienst = "mollie", code = 200) => doe("POST", "/api/koppelingen", { dienst, velden }, code);
let teller = 0;
async function factuur(taal = "nl") {
  const k = await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["jan@jansen.test"], plaats: "Dorpsstraat 1, 1234 AB Zeist" }); if (taal !== "nl") await doe("PUT", `/api/klanten/${k.id}/factuur`, { taal });
  const f = await doe("POST", "/api/facturen", { klant: k.id }); await doe("PATCH", `/api/facturen/${f.id}`, { regels: [{ tekst: "Advies", aantal: 10000, eenheid: "stuk", prijs: 10000, btw: "hoog" }] });
  return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: `2027-01-${10 + (teller++ % 15)}` });
}
const pad = (f: { id: string }) => `/api/facturen/${f.id}/betaallink`, lees = (f: { id: string }) => doe("GET", `/api/facturen/${f.id}`);
const extern = (f: { id: string }) => links.get(db.prepare("SELECT extern FROM betaallinks WHERE factuur_id = ? ORDER BY rowid DESC LIMIT 1").pluck().get(f.id) as string)!;
const ronde = async () => { db.prepare("UPDATE betaallinks SET gekeken = 0").run(); await betaalRonde(); };
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'werk.betaald' ORDER BY rowid").all() as { titel: string; tekst: string }[];

before(async () => {
  await new Promise<void>((r) => nep.listen(0, "127.0.0.1", r)); MOLLIE.basis = `http://127.0.0.1:${(nep.address() as AddressInfo).port}/v2`; lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00", volgende: "2027-0001", jaar: "2027" });
});
beforeEach(async () => { stuk = 0; bijStop = null; for (const t of ["klanten", "betaallinks", "koppelingen", "facturen", "factuur_betalingen", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { lokaalVoorTests(false); await app.close(); nep.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een proefsleutel of foute sleutel wordt niet aangenomen", async () => {
  assert.match((await koppel({ sleutel: "test_x" }, "mollie", 400)).error, /proefsleutel/); assert.match((await koppel({ sleutel: "live_fout" }, "mollie", 400)).error, /niet aan/);
  const f = await factuur(); assert.equal((await doe("GET", pad(f))).kan, false); await doe("POST", pad(f), {}, 404); assert.doesNotMatch((await lees(f)).mail.tekst, /Online/);
});

test("de link staat in de mail en de herinnering, en een betaling komt één keer in de boeken", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur(), r = await doe("POST", pad(f), {}); assert.equal(r.dienst, "Mollie"); assert.match(r.link, /^https:\/\/paymentlink\.mollie\.com\//);
  assert.deepEqual(extern(f).amount, { currency: "EUR", value: "121.00" }); assert.match(extern(f).description, new RegExp(`Factuur ${f.nummer}, Studio`));
  const n = await lees(f); assert.ok(n.mail.tekst.includes(`Online betalen: ${r.link}`)); assert.ok(n.herinnering.tekst.includes(r.link)); assert.equal(n.betaallink, r.link);
  const eerst = links.size; assert.equal((await doe("POST", pad(f), {})).link, r.link); assert.equal(links.size, eerst); // twee keer tikken maakt er geen twee
  await ronde(); assert.equal((await lees(f)).open, 12100); extern(f).paidAt = "2027-01-20T10:11:12+00:00"; await Promise.all([ronde(), doe("POST", `${pad(f)}/kijk`, {})]); await ronde();
  const na = await lees(f); assert.equal(na.open, 0); assert.deepEqual(na.betalingen.map((b: any) => [b.dag, b.bedrag]), [["2027-01-20", 12100]]); assert.equal(na.betaallink, null);
  assert.deepEqual(berichten().map((b) => b.titel), ["Je factuur is betaald"]); assert.match(berichten()[0].tekst, /Bakkerij Jansen, 2027-\d+, €\s121,00/); await doe("POST", pad(f), {}, 409);
});

test("klopt het bedrag niet meer, dan gaat de oude link dicht en komt er een nieuwe", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur("en"); await doe("POST", pad(f), {}); const oud = extern(f);
  await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: "2027-01-20", bedrag: 2100 }); assert.equal((await lees(f)).betaallink, null); assert.equal((await doe("GET", pad(f))).link, null);
  const r = await doe("POST", pad(f), {}); assert.equal(oud.archived, true); assert.equal(extern(f).amount.value, "100.00"); assert.ok((await lees(f)).herinnering.tekst.includes(`Pay online: ${r.link}`));
  // Helemaal betaald via de bank: ook de laatste link gaat dicht.
  await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: "2027-01-21" }); await ronde(); assert.equal(extern(f).archived, true); assert.equal(berichten().length, 0);
});

test("twee keer betaald: niets dubbel in de boeken, wel een bericht", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur(); await doe("POST", pad(f), {}); await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: "2027-01-20" });
  extern(f).paidAt = "2027-01-21T00:00:00Z"; await ronde(); assert.equal((await lees(f)).betalingen.length, 1); assert.equal(berichten()[0].titel, "Er is te veel betaald");
});

test("stoppen, ook als je klant op dat moment betaalt", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur(); await doe("POST", pad(f), {}); const r = await doe("DELETE", pad(f)); assert.equal(r.link, null); assert.equal(r.zelfGestopt, true); assert.equal(extern(f).archived, true); await doe("DELETE", pad(f), undefined, 404);
  await doe("POST", pad(f), {}); assert.equal(extern(f).archived, false); bijStop = () => { extern(f).paidAt = "2027-01-20T00:00:00Z"; }; await doe("DELETE", pad(f)); assert.equal((await lees(f)).open, 0);
});

test("een betaling die na het stoppen nog binnenkomt telt mee", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur(); await doe("POST", pad(f), {}); await doe("DELETE", pad(f)); extern(f).paidAt = "2027-01-20T00:00:00Z"; await ronde(); assert.equal((await lees(f)).open, 0);
});

test("een storing maakt niets stuk, en een ingetrokken sleutel geeft een bericht", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur(); stuk = 422; assert.match((await doe("POST", pad(f), {}, 409)).error, /Mollie zegt: The amount is lower/); assert.equal((await lees(f)).betaallink, null);
  stuk = 0; await doe("POST", pad(f), {}); stuk = 500; await ronde(); assert.equal((await lees(f)).open, 12100);
  stuk = 0; db.prepare("DELETE FROM koppelingen").run(); await ronde(); assert.equal((await doe("DELETE", pad(f))).link, null); // zonder koppeling kun je hem hier nog weghalen
});

test("je eigen betaalpagina vult bedrag en nummer in", async () => {
  for (const adres of ["https://{nummer}.nl/", "https://x.nl/{iets}"]) await koppel({ adres }, "betaalpagina", 400);
  await koppel({ adres: "https://paypal.me/studio/{bedrag}EUR?ref={nummer}" }, "betaalpagina"); const f = await factuur(), r = await doe("POST", pad(f), {}); assert.equal(r.link, `https://paypal.me/studio/121.00EUR?ref=${f.nummer}`); assert.equal(r.volgt, false);
  await ronde(); assert.equal((await lees(f)).open, 12100);
});

test("alleen bij je eigen facturen, en niet bij een concept", async () => {
  await koppel({ sleutel: "live_goed" }); const f = await factuur();
  for (const [m, p] of [["GET", pad(f)], ["POST", pad(f)], ["POST", `${pad(f)}/kijk`], ["DELETE", pad(f)]]) assert.ok([403, 404].includes((await call(m, p, m === "POST" ? {} : undefined, lid)).statusCode), `${m} ${p}`);
  const c = await doe("POST", "/api/facturen", { klant: f.klant }); await doe("POST", pad(c), {}, 409);
});

test("koppelingen staan bij Wie heeft toegang, en de eigenaar trekt ze in", async () => {
  await koppel({ sleutel: "live_goed" }); const t = await doe("GET", "/api/toegang"); assert.equal(t.koppelingen.length, 1); const { id, ...k } = t.koppelingen[0]; assert.deepEqual({ ...k, van: !!k.van }, { naam: "Mollie", soort: "betalen", van: true, gedeeld: false, werkt: true }); assert.doesNotMatch(JSON.stringify(t), /live_goed/);
  assert.ok((await doe("GET", "/api/logboek?groep=delen")).regels.some((r: any) => r.soort === "koppeling-bij" && r.detail === "Mollie"));
  assert.equal((await call("DELETE", `/api/toegang/koppelingen/${id}`, undefined, lid)).statusCode, 403); await doe("DELETE", `/api/toegang/koppelingen/${id}`); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0);
});
