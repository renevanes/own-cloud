/** Bijhouden wat bij een andere dienst staat, en oude mail ophalen: ze wachten als een andere server bijna vol is, en gaan daarna vanzelf verder. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak, mailtje } from "./helpers/fake-postvak.js";
import { nepDrive } from "./helpers/google-drive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "krapdienst-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "krap.test", MAIL_FROM: "rene@krap.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { meetServers } = await import("../src/krapste.js");

const MB = 1024 ** 2, TB = 1e12, echt = runtime.ruimtes;
let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, kpn: Awaited<ReturnType<typeof fakePostvak>>, token = "";
const doe = async (method: string, url: string, body?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.krap.test" } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
/** De server die het werk doet heeft genoeg; Praag krijgt zoveel vrij boven wat altijd vrij blijft. */
const praag = (over: number) => { runtime.ruimtes = async () => [{ id: "a", naam: "Amsterdam", hier: true, ruimte: { totaal: TB, vrij: TB } }, { id: "p", naam: "Praag", hier: false, ruimte: { totaal: 100 * MB, vrij: 64 * MB + over } }]; return meetServers(true); };
const mails = () => db.prepare("SELECT COUNT(*) FROM messages").pluck().get() as number;

before(async () => {
  g = await nepDrive(3); Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, intrekken: `${g.basis}/revoke`, info: `${g.basis}/tokeninfo`, basis: g.basis, mensen: g.basis, taken: g.basis }); lokaalVoorTests(true);
  kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim" }); process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  g.zet("brief", { name: "Brief.txt", data: "beste" }); g.zet("film", { name: "Film.txt", data: "f".repeat(4000) });
});
after(async () => { runtime.ruimtes = echt; lokaalVoorTests(false); await app.close(); await kpn.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Google Drive: het scherm noemt de server met de minste ruimte, en het ophalen wacht tot het daar past", async () => {
  await praag(1000);
  const k = await doe("POST", "/api/koppelingen", { dienst: "google-drive", velden: { id: "client-1", geheim: g.staat.geheim } }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), p = await app.inject({ method: "GET", url: g.log(adres) });
  await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] });
  const stand = async () => { const d = await doe("GET", "/api/gdrive"); return { ...d, b: d.bronnen[0] }; }, ronde = async () => { db.prepare("UPDATE gdrive_bron SET wacht = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
  await ronde(); let s = await stand(); assert.deepEqual([s.vrij, s.server, s.b.aantal], [64 * MB + 1000, "Praag", 2]);

  await doe("PUT", `/api/gdrive/${k.id}`, { aan: true }); await ronde(); s = await stand();
  assert.match(s.b.fout, /^Op Praag is niet genoeg ruimte vrij\. .*vanzelf verder\. Nieuwe mail komt gewoon binnen\.$/); assert.ok(s.b.binnen < 2); assert.ok(!g.staat.opgehaald.includes("film"), "niet eerst ophalen en dan pas kijken");
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.googledrive' AND tekst LIKE 'Op Praag%'").pluck().get(), 1, "de eigenaar hoort het één keer");

  await praag(50 * MB); await ronde(); s = await stand(); assert.deepEqual([s.b.fout, s.b.binnen], [null, 2]);
});

test("oude mail wacht op ruimte, nieuwe mail niet, en daarna komt de rest vanzelf", async () => {
  await praag(1 * MB); const id = (await doe("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added, nu = () => doe("POST", `/api/mail-kopie/${id}/nu?wait=1`, {});
  const bron = async () => (await doe("POST", "/api/overzetten/stand", {})).bronnen.find((b: { id: string }) => b.id === id);
  assert.equal((await doe("POST", "/api/overzetten/stand", {})).server, "Praag");
  await doe("PATCH", `/api/mail-kopie/${id}`, { on: true, days: 0, folder: "" }); await nu();
  assert.equal(mails(), 0); assert.match((await bron()).error, /Op Praag is niet genoeg ruimte/); assert.equal((await bron()).complete, false);
  kpn.imap.appendMessage("INBOX", [], new Date(), Buffer.from(mailtje("n1", "Net binnen"), "binary")); await nu(); assert.equal(mails(), 1, "nieuwe mail komt gewoon binnen");
  await praag(900 * MB); await nu(); assert.equal((await bron()).error, null); assert.equal((await bron()).complete, true); assert.ok(mails() > 1);
});
