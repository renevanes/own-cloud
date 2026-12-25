/** Post in een gedeeld postvak verdelen: wie doet wat, wanneer staat iets weer open, en wie ziet de notities. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "post-verdelen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { nieuweMail } = await import("../src/meldingen/mail.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", tim = "", sanneId = 0, timId = 0, vak = 0, eerste = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const post = (id: string, onderwerp: string, extra = "") => storeRawMessage(Buffer.from(`From: Klant <klant@buiten.test>\r\nTo: info@zaak.test\r\nSubject: ${onderwerp}\r\nMessage-ID: <${id}@buiten.test>\r\n${extra}\r\nHallo`), { userId: vak }) as Promise<number>;
const lijst = async (team: string, token = owner, box: number | string = vak) => ok(await call("GET", `/api/mail/messages?folder=inbox&team=${team}&postvak=${box}`, undefined, token)).map((m: any) => m.subject).sort();
const zet = (id: number, body: object, token = owner) => call("PUT", `/api/mail/messages/${id}/team`, body, token);
const meldingen = (id: number, soort: string) => db.prepare("SELECT tekst FROM meldingen WHERE user_id = ? AND soort = ?").pluck().all(id, soort) as string[];

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  vak = ok(await call("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [1, sanneId] })).id;
  eerste = await post("a", "Offerte"); await post("b", "Klacht");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een gesprek aan iemand geven, en daarop de lijst kleiner maken", async () => {
  assert.deepEqual(await lijst("niemand"), ["Klacht", "Offerte"]);
  const d = ok(await zet(eerste, { wie: sanneId })); assert.deepEqual([d.wie, d.klaar, d.mensen.map((m: any) => m.naam).includes("Sanne")], [sanneId, false, true]);
  assert.deepEqual(meldingen(sanneId, "mail.toegewezen"), ["Offerte"]);
  assert.deepEqual(await lijst("niemand"), ["Klacht"]); assert.deepEqual(await lijst("mij", sanne), ["Offerte"]); assert.deepEqual(await lijst("mij", sanne, "alle"), ["Offerte"]); assert.deepEqual(await lijst("mij"), []);
  const rij = ok(await call("GET", `/api/mail/messages?folder=inbox&postvak=${vak}`)).find((m: any) => m.id === eerste);
  assert.deepEqual(rij.team, { wie: { id: sanneId, naam: "Sanne" }, klaar: false, notities: 0 });
  assert.equal((await zet(eerste, { wie: timId })).statusCode, 400, "Tim mag niet in dit postvak");
  assert.equal((await zet(eerste, { wie: 1 }, tim)).statusCode, 404);
});

test("gedeelde post in beeld: wat op antwoord wacht, van niemand en van jou", async () => {
  const stand = async (t = owner) => ok(await call("GET", "/api/postvakken/stand", undefined, t)).vakken;
  const [v] = await stand(sanne); assert.deepEqual([v.naam, v.open, v.niemand, v.mij, v.per], ["Info", 2, 1, 1, [{ naam: "Sanne", n: 1 }]]); assert.ok(v.oudste <= Date.now());
  assert.equal((await stand())[0].mij, 0); assert.deepEqual(await stand(tim), [], "Tim mag niet in dit postvak");
  const sleutel = db.prepare("SELECT thread_key FROM messages WHERE id = ?").pluck().get(eerste);
  // Wie antwoordde, wacht zelf op antwoord: dan staat het niet meer open. Oude mail telt niet mee.
  db.prepare("INSERT INTO messages (user_id, thread_key, folder, date, from_addr, subject, raw_path, size) SELECT user_id, thread_key, 'sent', date + 1, from_addr, subject, raw_path, size FROM messages WHERE id = ?").run(eerste); assert.equal((await stand())[0].open, 1);
  db.prepare("DELETE FROM messages WHERE thread_key = ? AND folder = 'sent'").run(sleutel); assert.equal((await stand())[0].open, 2);
  const toen = db.prepare("SELECT id, date FROM messages").all() as { id: number; date: number }[]; db.prepare("UPDATE messages SET date = date - ?").run(40 * 864e5); assert.deepEqual([(await stand())[0].open, (await stand())[0].oudste], [0, null]); for (const m of toen) db.prepare("UPDATE messages SET date = ? WHERE id = ?").run(m.date, m.id);
});

test("een antwoord gaat alleen naar wie het gesprek doet, en zet het weer open", async () => {
  ok(await zet(eerste, { klaar: true }, sanne)); assert.deepEqual(await lijst("mij", sanne), []); assert.deepEqual(await lijst("klaar"), ["Offerte"]);
  const nieuw = await post("a2", "Re: Offerte", "In-Reply-To: <a@buiten.test>\r\nReferences: <a@buiten.test>\r\n");
  nieuweMail([{ userId: vak, id: nieuw }]);
  const kreeg = (wie: number) => db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = ? AND soort = 'mail.nieuw' AND bericht = ?").pluck().get(wie, nieuw);
  assert.deepEqual([kreeg(sanneId), kreeg(1)], [1, 0]);
  assert.deepEqual(await lijst("klaar"), []); assert.deepEqual(await lijst("mij", sanne), ["Offerte", "Re: Offerte"]);
  // Wie iets afhandelt dat van niemand was, heeft het gedaan.
  const klacht = db.prepare("SELECT id FROM messages WHERE subject = 'Klacht'").pluck().get() as number;
  assert.equal(ok(await zet(klacht, { klaar: true })).wie, 1); assert.equal(ok(await zet(klacht, { klaar: false })).klaar, false);
});

test("notities en wie er aan het antwoorden is: alleen voor de mensen in het postvak", async () => {
  ok(await call("POST", `/api/mail/messages/${eerste}/notities`, { tekst: "Korting <b>mag</b>" }));
  assert.deepEqual(meldingen(sanneId, "mail.notitie"), ["Offerte"]);
  const d = ok(await call("GET", `/api/mail/messages/${eerste}/team`, undefined, sanne)); assert.deepEqual(d.notities.map((n: any) => [n.tekst, n.ik]), [["Korting <b>mag</b>", false]]); assert.deepEqual(d.schrijft, []);
  assert.equal((await call("DELETE", `/api/mail/messages/${eerste}/notities/${d.notities[0].id}`, undefined, sanne)).statusCode, 404);
  for (const [m, pad, b] of [["GET", "team"], ["POST", "notities", { tekst: "x" }]] as const) assert.equal((await call(m, `/api/mail/messages/${eerste}/${pad}`, b, tim)).statusCode, 404);
  db.prepare("INSERT INTO mail_drafts VALUES ('concept', ?, ?, ?)").run(sanneId, JSON.stringify({ replyToId: eerste, text: "Beste klant" }), Date.now());
  assert.deepEqual(ok(await call("GET", `/api/mail/messages/${eerste}/team`)).schrijft, ["Sanne"]);
  // In je eigen postvak valt er niets te verdelen.
  const eigen = await storeRawMessage(Buffer.from("From: a@buiten.test\r\nTo: rene@zaak.test\r\nSubject: Eigen\r\nMessage-ID: <e@buiten.test>\r\n\r\nHoi")) as number;
  assert.equal((await zet(eigen, { wie: 1 })).statusCode, 400);
  assert.ok(!(await lijst("niemand", owner, "alle")).includes("Eigen"));
});

test("uit het postvak is ook van het gesprek af, en met het postvak gaan de notities weg", async () => {
  ok(await call("PATCH", `/api/postvakken/${vak}`, { members: [1] })); assert.equal(ok(await call("GET", `/api/mail/messages/${eerste}/team`)).wie, null);
  ok(await call("DELETE", `/api/postvakken/${vak}`, { confirm: "info@zaak.test" }));
  assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM gesprek_team) + (SELECT COUNT(*) FROM gesprek_notities)").pluck().get(), 0);
});
