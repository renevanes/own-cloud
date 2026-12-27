/** De Dienst in het Engels: beheerscherm, foutmeldingen, mails en facturen; en wat een mens schrijft blijft zoals het is. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { mailKlant } from "../src/broker/mail.js";
import { renderInvoiceHtml } from "../src/broker/invoice.js";
import { freePort } from "./helpers/cluster.js";

const EN = { "accept-language": "en-GB,en;q=0.9" };

test("Dienst: schermen, fouten en inlogcode volgen de taal van wie kijkt", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dienst-engels-")), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const broker = await createBroker(loadConfig({ BROKER_DATA_DIR: dir, BROKER_PORT: String(port), BROKER_PUBLIC_URL: url, BROKER_LIST_URL: "uit" }), { zonderSlot: true });
  const mails: { to: string; subject: string; text: string }[] = [];
  broker.ctx.mail = { send: async (to, subject, text) => { mails.push({ to, subject, text }); } };
  await broker.app.listen({ port, host: "127.0.0.1" });
  t.after(async () => { await broker.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const app = await fetch(`${url}/beheer/account.js`, { headers: EN }), js = await app.text();
  assert.equal(app.status, 200);
  assert.match(app.headers.get("content-security-policy")!, /script-src 'self'/);
  assert.match(js, /My account/); assert.doesNotMatch(js, /Mijn account<\/h1>/);
  assert.match(await (await fetch(`${url}/beheer/`, { headers: EN })).text(), /<html lang="en">/);
  assert.match(await (await fetch(`${url}/beheer/account.js`)).text(), /Mijn account/, "zonder taal gewoon Nederlands");
  assert.match(await (await fetch(`${url}/beheer/shared/talen.js`)).text(), /English/);
  assert.match(await (await fetch(`${url}/betaald`, { headers: EN })).text(), /Back to your cloud/);
  assert.match(await (await fetch(`${url}/uitnodiging/BESTAATNIET`, { headers: EN })).text(), /This invitation no longer works[\s\S]*This code does not exist\. Ask/);

  const post = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(url + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await (await post("/v1/auth/start", { email: "fout" }, EN)).json()).error, "Fill in a valid email address");
  // De app geeft zijn taal mee; het antwoord blijft Nederlands (de app vertaalt zelf), de mail niet.
  assert.match((await (await post("/v1/auth/start", { email: "fout" }, { "x-taal": "en" })).json()).error, /geldig e-mailadres/);
  assert.equal((await post("/v1/auth/start", { email: "ada@huis.test" }, { "x-taal": "en" })).status, 202);
  const code = /^Your sign-in code: (\d{6})$/.exec(mails[0].subject)![1];
  assert.match(mails[0].text, /valid for 15 minutes/); assert.match(mails[0].text, new RegExp(code));
  const { token } = await (await post("/v1/auth/verify", { email: "ada@huis.test", code }, { "x-taal": "en" })).json() as { token: string };
  const taal = () => (broker.ctx.db.prepare("SELECT taal FROM customers").get() as { taal: string }).taal;
  assert.equal(taal(), "en");
  await fetch(`${url}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(taal(), "en", "een verzoek zonder taal verandert niets");
  await fetch(`${url}/v1/me`, { headers: { authorization: `Bearer ${token}`, "x-taal": "nl" } });
  assert.equal(taal(), "nl");
});

test("mail aan een klant: onze zinnen vertaald, het antwoord van een mens niet", async () => {
  const uit: string[] = [], m = { send: async (_to: string, onderwerp: string, tekst: string) => { uit.push(onderwerp, tekst); } };
  const antwoord = "Betaald.\n\nJe cloud staat klaar om te starten";
  const mail = (taal: string) => mailKlant(m, { email: "ada@huis.test", taal }, (vast) => `Antwoord op je vraag: ${vast("Factuur")}`,
    (vast) => `Hallo,\n\n${vast("Kim")} heeft je vraag beantwoord:\n\n${vast(antwoord)}\n\nJe kunt reageren in de Eigen Cloud-app, onder Hulp.\n\nGroet,\n${vast("Dienst")}`);
  await mail("en");
  assert.equal(uit[0], "Answer to your question: Factuur");
  assert.equal(uit[1], `Hello,\n\nKim has answered your question:\n\n${antwoord}\n\nYou can reply in the Eigen Cloud app, under Help.\n\nKind regards,\nDienst`);
  await mail("nl");
  assert.equal(uit[2], "Antwoord op je vraag: Factuur");
});

test("factuur: zelfde bedragen in de notatie van de taal", () => {
  const d = { number: "EC-2026-0001", date: "2026-03-05", paidOn: "2026-03-05", orderId: "abc", description: "Eigen Cloud Gezin — huis.test", period: "5 maart – 4 april 2026", method: "SEPA-incasso", currency: "EUR",
    amountIncl: "1234.50", vatPercent: 21, amountExcl: "1020.25", vatAmount: "214.25", seller: { name: "Prijs B.V.", address: ["Dorpsstraat 1"], kvk: "12345678", vat: "NL1" }, customer: { name: "Klant", company: null, address: ["Betaald 2"], email: "ada@huis.test" } } as unknown as Parameters<typeof renderInvoiceHtml>[0];
  const en = renderInvoiceHtml(d, "en"), nl = renderInvoiceHtml(d);
  for (const s of ["<h1>Invoice</h1>", "€ 1,234.50", "€ 214.25", "5 March 2026", "5 March – 4 April 2026", "Paid on 5 March 2026 via SEPA direct debit.", "Prijs B.V.", "<strong>Klant</strong>", "Betaald 2", "EC-2026-0001", "Print</button>"]) assert.ok(en.includes(s), `${s} ontbreekt`);
  for (const s of ["€ 1.234,50", "5 maart 2026", "Afdrukken</button>"]) assert.ok(nl.includes(s), `${s} ontbreekt`);
});
