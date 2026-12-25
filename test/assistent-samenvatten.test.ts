/** Samenvatten met één tik: alleen het aangewezen stuk, alleen als je het zelf mag openen, en een lange tekst in delen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "samenvatten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", EIGEN_AI_MOTOR: path.resolve("test/helpers/nep-motor.mjs") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { delen, MAX_DELEN, zonderHerhaling } = await import("../src/assistent/samenvatten.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const vat = (over: object, token = owner) => call("POST", "/api/assistent/vraag", { vraag: "Vat samen", over }, token);
const mail = (id: string, tekst: string, dag: string, extra = "", van = "Garage <info@garage.test>") => storeRawMessage(Buffer.from(`From: ${van}\r\nTo: rene@huis.test\r\nSubject: Rekening auto\r\nDate: ${dag}\r\nMessage-ID: <${id}@garage.test>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${tekst}`));

before(async () => {
  app = await buildApp(); setPassword("wachtwoord-voor-test"); owner = createToken(undefined, "test");
  await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).json().token;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een mail met wat eraan voorafging, zonder herhaalde tekst, en niet voor een ander", async () => {
  await mail("een", "De rekening is 150 euro.", "Mon, 21 Dec 2026 10:00:00 +0100");
  const id = await mail("twee", "Wilt u voor 1 januari betalen?\r\n\r\nOp ma 21 dec 2026 om 10:00 schreef Garage:\r\n> De rekening is 150 euro.", "Tue, 22 Dec 2026 10:00:00 +0100", "In-Reply-To: <een@garage.test>\r\nReferences: <een@garage.test>\r\n");
  await mail("drie", "Dit kwam pas later.", "Wed, 23 Dec 2026 10:00:00 +0100", "In-Reply-To: <een@garage.test>\r\nReferences: <een@garage.test>\r\n");
  const r = await vat({ soort: "mail", id: String(id) }); assert.equal(r.statusCode, 200, r.body);
  const v = r.json(), tekst = v.berichten[1].content as string;
  assert.equal(v.delen, 1); assert.equal(tekst.split("150 euro").length, 2); assert.match(tekst, /voor 1 januari betalen/); assert.doesNotMatch(tekst, /pas later|schreef Garage/);
  assert.deepEqual(v.bronnen.map((b: any) => [b.soort, b.id]), [["mail", id]]);
  assert.equal((await vat({ soort: "mail", id: String(id) }, lid)).statusCode, 404);
  assert.equal((await vat({ soort: "mail", id: "99999" })).statusCode, 404);
  assert.equal((await vat({ soort: "kluis", id: "1" })).statusCode, 400);
});

test("een notitie: kort in één keer, lang in delen en dan één samenvatting", async () => {
  const kort = (await call("POST", "/api/notities", { titel: "Leeg", tekst: "" })).json().id, zinnen = Array.from({ length: 400 }, (_, i) => `Dit is zin nummer ${i} van het verslag.`);
  const lang = (await call("POST", "/api/notities", { titel: "Verslag", tekst: zinnen.join(" ") })).json().id;
  assert.equal((await vat({ soort: "notities", id: String(kort) })).statusCode, 200);
  assert.equal((await vat({ soort: "notities", id: String(lang) }, lid)).statusCode, 404);
  const eerste = (await vat({ soort: "notities", id: String(lang) })).json(), n = eerste.delen as number; assert.ok(n >= 2 && n <= 4, String(n)); assert.match(eerste.berichten[1].content, /hooguit vier korte regels/);
  const alles = await Promise.all(Array.from({ length: n }, (_, deel) => vat({ soort: "notities", id: String(lang), deel })));
  for (const [i] of zinnen.entries()) assert.ok(alles.some((x) => (x.json().berichten[1].content as string).includes(`zin nummer ${i} `)), `zin ${i} mist`);
  const slot = (await vat({ soort: "notities", id: String(lang), punten: ["- punt een", "- punt twee"] })).json();
  assert.match(slot.berichten[1].content, /punt een\n- punt twee/); assert.match(slot.berichten[1].content, /hooguit vijf korte punten/); assert.doesNotMatch(slot.berichten[1].content, /zin nummer/);
});

test("een uitgeschreven gesprek alleen van jezelf en als het onderdeel aan staat", async () => {
  const { bak } = await import("../src/persoonlijk/bak.js"), gesprekken = bak<{ naam: string }>("uitschrijven", "gesprek");
  const id = gesprekken.maak(1, { naam: "Garage" }); gesprekken.zet(1, id, { naam: "Garage" }, { data: JSON.stringify([[0, "Uw auto is klaar."], [900, "Tot vijf uur."]]) });
  assert.equal((await vat({ soort: "gesprek", id })).statusCode, 404);
  assert.equal((await call("PUT", "/api/uitbreidingen/uitschrijven", { aan: true, anderen: true })).statusCode, 200); await call("PUT", "/api/uitbreidingen/uitschrijven/mij", { aan: true }); await call("PUT", "/api/uitbreidingen/uitschrijven/mij", { aan: true }, lid);
  const r = await vat({ soort: "gesprek", id }); assert.equal(r.statusCode, 200, r.body); assert.match(r.json().berichten[1].content, /Uw auto is klaar\. Tot vijf uur\./);
  assert.equal((await vat({ soort: "gesprek", id }, lid)).statusCode, 404);
});

test("knippen raakt niets kwijt, en alleen wat iemand zelf schreef telt", () => {
  const woorden = Array.from({ length: 3000 }, (_, i) => `w${i}`), stukken = delen(woorden.join(" "), 500);
  assert.ok(stukken.every((s) => s.length <= 500)); assert.deepEqual(stukken.join(" ").split(" "), woorden);
  assert.deepEqual(delen("x".repeat(1200), 500).map((s) => s.length), [500, 500, 200]); assert.deepEqual(delen("", 500), []); assert.ok(MAX_DELEN >= 8);
  assert.equal(zonderHerhaling("Goed idee.\n\nOn Mon, Dec 21, 2026 at 10:00 AM Garage wrote:\n> oud"), "Goed idee.");
  assert.equal(zonderHerhaling("> alleen herhaling"), "> alleen herhaling");
});
