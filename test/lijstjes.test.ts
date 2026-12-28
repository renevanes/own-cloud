/** Afvinklijstjes in notities (ook vanzelf weer open), de weeknummers van de agenda en wat de assistent onthoudt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lijstjes-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { openLijstjes, volgendeKeer } = await import("../src/taken/herhaal.js");
const { opstellen } = await import("../src/assistent/index.js");
const web = (naam: string) => import(new URL(`../web/features/${naam}.js`, import.meta.url).href);

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("van tekst een lijstje en terug", async () => {
  const src = fs.readFileSync(new URL("../web/features/lijstjes.js", import.meta.url), "utf8").replace(/^import .*$/gm, "");
  const l = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  assert.equal(l.maakLijstje("Winkel:\n- melk\n2. brood\n\n[ ] kaas\n☑ ei"), "Winkel:\n☐ melk\n☐ brood\n\n☐ kaas\n☑ ei");
  assert.equal(l.erbij("☐ melk\n", "brood, kaas"), "☐ melk\n☐ brood\n☐ kaas"); assert.equal(l.erbij("", "a, b\nc"), "☐ a, b\n☐ c"); assert.equal(l.erbij("☐ x", " "), "☐ x");
  assert.equal(l.zetVinkje("kop\n☐ a\n☐ b", 2, true), "kop\n☐ a\n☑ b"); assert.equal(l.zetVinkje("kop\n☑ a", 0, true), "kop\n☑ a");
  assert.equal(l.zonderAfgevinkt("kop\n☑ a\n☐ b"), "kop\n☐ b"); assert.equal(l.allesOpen("☑ a ☑\n☐ b"), "☐ a ☑\n☐ b"); assert.equal(l.isLijstje("a ☐ b"), false);
  // Terugdraaien geeft precies terug wat er stond; schreef je intussen verder, dan blijft dat ook staan.
  const voor = "kop:\n☑ a\n☐ b\n☑ c", weg = l.zonderAfgevinkt(voor), open = l.allesOpen(voor);
  assert.equal(l.draaiTerug(voor, weg, weg), voor); assert.equal(l.draaiTerug(voor, weg, `${weg}\n☐ d`), "kop:\n☐ b\n☐ d\n☑ a\n☑ c");
  assert.equal(l.draaiTerug(voor, open, open), voor); assert.equal(l.draaiTerug(voor, open, `${open}\n☐ d`), `${voor}\n☐ d`);
});

test("wanneer een lijstje weer opengaat", () => {
  assert.equal(volgendeKeer("dag", "2026-12-31"), "2027-01-01"); assert.equal(volgendeKeer("werkdag", "2026-12-25"), "2026-12-28");
  assert.equal(volgendeKeer("week", "2026-12-28"), "2027-01-04", "vandaag maandag: pas volgende week"); assert.equal(volgendeKeer("week", "2026-12-27"), "2026-12-28");
  assert.equal(volgendeKeer("maand", "2026-12-01"), "2027-01-01"); assert.equal(volgendeKeer("maand", "2027-01-31"), "2027-02-01");
});

test("een lijstje gaat op de dag zelf vanzelf open, in de tijd van de gebruiker, en maar één keer", async () => {
  const { id } = ok(await call("POST", "/api/notities", { titel: "Ochtend", tekst: "☑ tanden\n☐ bed" })), lees = async () => ok(await call("GET", `/api/notities/${id}`));
  assert.equal((await lees()).herhaal, "");
  ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "dag", tz: "Europe/Amsterdam" })); const eerst = await lees(); assert.equal(eerst.herhaal, "dag");
  assert.equal(openLijstjes(), 0);
  db.prepare("UPDATE notitie_herhaal SET volgende = '2027-03-10' WHERE note_id = ?").run(id);
  assert.equal(openLijstjes(Date.parse("2027-03-09T22:59:00Z")), 0, "in Amsterdam nog de negende");
  assert.equal(openLijstjes(Date.parse("2027-03-09T23:01:00Z")), 1); const na = await lees();
  assert.equal(na.tekst, "☐ tanden\n☐ bed"); assert.ok(na.gewijzigd > eerst.gewijzigd);
  assert.equal(openLijstjes(Date.parse("2027-03-10T08:00:00Z")), 0);
  ok(await call("PATCH", `/api/notities/${id}`, { tekst: "☑ tanden", basis: eerst.gewijzigd }), 409); // wie nog de oude tekst had, overschrijft niets
  ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "" })); assert.equal((await lees()).herhaal, "");
  ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "dag" }, lid), 404); ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "jaar" }), 400); ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "dag", tz: "Mars/X" }), 400);
});

test("het herhalen verdwijnt met de notitie", async () => {
  const { id } = ok(await call("POST", "/api/notities", { titel: "", tekst: "☑ x" })), over = () => db.prepare("SELECT COUNT(*) FROM notitie_herhaal WHERE note_id = ?").pluck().get(id);
  ok(await call("PUT", `/api/notities/${id}/herhaal`, { elke: "week" })); assert.equal(over(), 1);
  ok(await call("DELETE", `/api/notities/${id}`)); ok(await call("DELETE", `/api/notities/${id}`)); assert.equal(over(), 0);
});

test("weeknummers rond de jaarwisseling", async () => {
  const { weeknummer } = await web("agendalijst"), w = (j: number, m: number, d: number) => weeknummer(new Date(j, m - 1, d));
  assert.deepEqual([w(2026, 1, 1), w(2026, 12, 28), w(2027, 1, 1), w(2027, 1, 3), w(2027, 1, 4), w(2024, 12, 30), w(2026, 6, 15)], [1, 53, 53, 53, 1, 1, 25]);
});

test("de assistent onthoudt wat je vraagt, alleen voor jou, en geen wachtwoorden", async () => {
  const zet = (onthoud: string[], token = lid) => call("PUT", "/api/assistent/mijn", { onthoud }, token), systeem = async (wie: number) => (await opstellen(wie, { vraag: "Wat eten we?" }, 3600)).berichten[0].content;
  assert.deepEqual(ok(await zet(["Ik eet  geen vlees ", "Ik eet geen vlees", ""])).onthoud, ["Ik eet geen vlees"]);
  assert.match(await systeem(lidId), /- Ik eet geen vlees/); assert.doesNotMatch(await systeem(1), /vlees/);
  ok(await call("PUT", "/api/assistent/mijn", { lengte: "kort" }, lid)); assert.match(await systeem(lidId), /vlees/, "een andere keuze laat het staan");
  for (const x of ["Mijn wachtwoord is hond", "Mijn pincode is 1234", "Mijn rekening is NL91 ABNA 0417 1643 00"]) assert.match(ok(await zet([x]), 400).error, /Kluis/);
  ok(await zet(Array.from({ length: 40 }, (_, i) => `${i} ${"x".repeat(150)}`)));
  assert.match(await systeem(lidId), /- 39 x/); assert.doesNotMatch(await systeem(lidId), /- 0 x/, "het nieuwste gaat voor");
  ok(await zet([])); assert.doesNotMatch(await systeem(lidId), /vlees/); deleteUserData(lidId);
});
