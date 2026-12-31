import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak, mailtje } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailperiode-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "vanes.test";
process.env.MAIL_FROM = "rene@vanes.test";
process.env.GMAIL_IMAP_HOST = "127.0.0.1";
process.env.GMAIL_IMAP_SECURE = "0";

const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { bronnen, stand } = await import("../src/mail/kopie.js");
const { anderePeriode } = await import("../src/mail/ophalen.js");
const { kiesPeriode, periodeVan, vandaagNl } = await import("../src/mail/periode.js");
const { erbij } = await import("../src/mail/schatting.js");
const { lees, vanDagen, PERIODEN } = await import(new URL("../web/shared/periode.js", import.meta.url).href) as {
  lees(t: string, v: string): { periode: string; since: number | null; days: number; fout?: string }; vanDagen(d: number): string; PERIODEN: string[] };

const DAG = 864e5, dagen = (n: number) => new Date(Date.now() - n * DAG), dag = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString().slice(0, 10));
const GMAIL = "rene@gmail.com", ALL = "[Gmail]/All Mail";
/** In elk postvak: vandaag, 60, 200 en 1000 dagen oud. */
const OUD = [0, 60, 200, 1000];
const gmailImap = hoodiecrow({
  plugins: ["ID", "SPECIAL-USE", "X-GM-EXT-1", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"], users: { [GMAIL]: { password: "abcdefghijklmnop" } },
  storage: { INBOX: {}, "": { separator: "/", folders: { "[Gmail]": { flags: ["\\Noselect"], folders: {
    "All Mail": { "special-use": "\\All", messages: [...OUD].reverse().map((n) => ({ raw: mailtje(`g${n}`, `Gmail ${n}`), flags: [], internaldate: dagen(n), "X-GM-LABELS": ["\\Inbox"] })) }, Trash: { "special-use": "\\Trash" } } } } } },
});
let app: Awaited<ReturnType<typeof buildApp>>, auth: Record<string, string>, kpn: Awaited<ReturnType<typeof fakePostvak>>, id = "";
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as never, headers: auth });
const good = async (method: string, url: string, payload?: unknown) => { const r = await call(method, url, payload); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const hier = (letter: string) => (db.prepare("SELECT message_id FROM messages WHERE message_id LIKE ? ORDER BY message_id").pluck().all(`<${letter}%@elders.test>`) as string[]).map((m) => Number(m.slice(2).split("@")[0])).sort((a, b) => a - b);
const weg = (m: string) => db.prepare("DELETE FROM messages WHERE message_id = ?").run(`<${m}@elders.test>`);
const bron = (l: { sources: { id: string }[] }) => l.sources.find((s) => s.id === id) as unknown as { periode: string; days: number; since: number | null; status: { error: string | null } };
const kies = async (keuze: object) => { await good("PATCH", `/api/mail-kopie/${id}`, { on: true, folder: "", ...keuze }); const s = bron(await good("POST", `/api/mail-kopie/${id}/nu?wait=1`, {})); assert.equal(s.status.error, null); return s; };
const gmail = async (keuze: object) => { await good("PUT", "/api/gmail", { mode: "naast", address: GMAIL, password: "abcdefghijklmnop", scope: { label: "", ...keuze } }); const r = await good("POST", "/api/gmail/sync?wait=1", {}); assert.equal(r.status.error, null); return r; };

before(async () => {
  kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim" }); process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  kpn.imap.getMailbox("INBOX").messages.splice(0); kpn.imap.getMailbox("Verzonden").messages.splice(0); kpn.imap.getMailbox("Familie").messages.splice(0);
  for (const n of [...OUD].reverse()) kpn.imap.appendMessage("INBOX", [], dagen(n), mailtje(`k${n}`, `KPN ${n}`));
  await new Promise<void>((r) => gmailImap.listen(0, "127.0.0.1", () => r())); process.env.GMAIL_IMAP_PORT = String(gmailImap.address().port);
  app = await buildApp(); setPassword("eerste-wachtwoord");
  auth = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } })).json().token };
  id = (await good("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added;
});
after(async () => { await app.close(); await Promise.all([kpn.close(), new Promise((r) => gmailImap.close(r))]); fs.rmSync(tmp, { recursive: true, force: true }); });

test("grenzen: maandeinde, schrikkeldag, vandaag, morgen en veel te ver", () => {
  const bij = (t: string, v: string) => { const k = lees(t, v); return k.fout ?? dag(k.since); };
  assert.equal(bij("30d", "2026-12-30"), "2026-11-30");
  assert.equal(bij("1m", "2026-03-31"), "2026-02-28"); assert.equal(bij("1m", "2028-03-31"), "2028-02-29"); assert.equal(bij("1m", "2026-01-31"), "2025-12-31");
  assert.equal(bij("1j", "2028-02-29"), "2027-02-28"); assert.equal(bij("6m", "2026-08-31"), "2026-02-28"); assert.equal(bij("18m", "2026-12-30"), "2025-06-30");
  assert.equal(bij("2026-12-30", "2026-12-30"), "2026-12-30"); assert.equal(bij("2026-12-31", "2026-12-30"), "toekomst");
  assert.equal(bij("2026-02-31", "2026-12-30"), "datum"); assert.equal(bij("2026-13-01", "2026-12-30"), "datum");
  for (const t of ["0d", "", "d", "-3d", "1.5j", "3w", "abc", "999999999999d"]) assert.equal(bij(t, "2026-12-30"), "getal", t);
  assert.equal(bij("101j", "2026-12-30"), "ver"); assert.equal(bij("60j", "2026-12-30"), "ver"); assert.equal(bij("1969-12-31", "2026-12-30"), "ver"); assert.equal(bij("1970-01-01", "2026-12-30"), "1970-01-01");
});

test("een oudere server begrijpt het aantal dagen: 0 alleen bij alles, en een jaar blijft 365", () => {
  assert.equal(lees("2026-12-30", "2026-12-30").days, 1, "vandaag mag niet alles worden");
  assert.deepEqual([lees("alles", "2026-12-30").days, lees("30d", "2026-12-30").days, lees("1j", "2028-12-30").days, lees("12m", "2026-12-30").periode, lees("24m", "2026-12-30").periode], [0, 30, 365, "1j", "2j"]);
  assert.deepEqual([vanDagen(0), vanDagen(30), vanDagen(365)], ["alles", "30d", "1j"]);
  for (const p of PERIODEN) assert.equal(lees(p, vandaagNl()).periode, p);
});

test("een keuze van een oudere app of server blijft werken naast een eigen periode", () => {
  const oud = { days: 30, since: Date.parse("2026-01-01") }; assert.equal(periodeVan(oud), "30d");
  assert.deepEqual(kiesPeriode({ days: 30 }, oud), oud, "dezelfde periode schuift niet op"); assert.deepEqual(kiesPeriode({ days: 30, periode: "30d" }, oud), oud);
  const nieuw = kiesPeriode({ days: 180, periode: "6m" }, oud); assert.equal(periodeVan(nieuw), "6m");
  assert.deepEqual(kiesPeriode({ days: nieuw.days }, nieuw), nieuw, "een oudere app stuurt alleen de dagen terug");
  // Een oudere server verandert `days` en `since`, en laat `gekozen` staan.
  assert.equal(periodeVan({ ...nieuw, days: 365, since: Date.parse("2025-01-01") }), "1j");
  assert.equal(kiesPeriode({ days: 0 }, nieuw).since, null);
});

test("langer: alleen het oudere stuk; korter: niets; halverwege: nog eens langs", () => {
  const S = Date.parse("2026-06-01"), klaar = { uidValidity: "1", lastUid: 9, lowUid: 1, since: S };
  assert.deepEqual(anderePeriode(klaar, S - 100 * DAG), { ...klaar, since: S - 100 * DAG, lowUid: 10, tot: S + 2 * DAG });
  assert.deepEqual(anderePeriode(klaar, null), { ...klaar, since: null, lowUid: 10, tot: S + 2 * DAG });
  assert.deepEqual(anderePeriode(klaar, S + DAG), { ...klaar, since: S + DAG }); assert.equal(anderePeriode({ ...klaar, since: null }, S).lowUid, 1);
  const half = anderePeriode({ ...klaar, lowUid: 5 }, null); assert.deepEqual([half.lowUid, half.tot], [10, undefined]);
  assert.equal(anderePeriode({ ...klaar, lowUid: 5, tot: S + 50 * DAG }, null).tot, S + 50 * DAG, "wat al langs was, blijft langs geweest");
  assert.deepEqual([erbij(true, S, S - DAG), erbij(true, S, S + DAG), erbij(true, null, S), erbij(false, S, null)], [{ since: S - DAG, tot: S }, null, null, { since: null, tot: null }]);
});

test("een onmogelijke keuze wordt geweigerd in gewone taal, en er verandert niets", async () => {
  const morgen = new Date(Date.parse(vandaagNl()) + DAG).toISOString().slice(0, 10), voor = JSON.stringify(bronnen());
  for (const [periode, zin] of [[morgen, /toekomst/], ["0d", /heel getal/], ["2026-02-31", /geldige datum/], ["90j", /te ver terug/]] as [string, RegExp][])
    for (const [m, url, body] of [["PATCH", `/api/mail-kopie/${id}`, { on: true, days: 1, periode }], ["POST", `/api/mail-kopie/${id}/schatting`, { days: 1, periode }], ["PUT", "/api/gmail", { scope: { days: 1, periode, label: "" } }], ["POST", "/api/gmail/schatting", { scope: { days: 1, periode, label: "" } }]] as [string, string, object][]) {
      const r = await call(m, url, body); assert.equal(r.statusCode, 400, `${url} ${periode}`); assert.match(r.json().error, zin);
    }
  assert.equal(JSON.stringify(bronnen()), voor); assert.equal(getSetting("gmail_scope"), undefined);
});

test("ander postvak: langer haalt alleen het ontbrekende, korter laat alles staan, en niets komt dubbel", async () => {
  let s = await kies({ days: 30, periode: "30d" }); assert.deepEqual(hier("k"), [0]);
  s = await kies({ days: 90, periode: "3m" }); assert.equal(s.periode, "3m"); assert.deepEqual(hier("k"), [0, 60]);
  weg("k0"); // hier definitief weggegooid
  const begin = dag(dagen(300).getTime())!; s = await kies({ days: 300, periode: begin }); assert.equal(s.periode, begin); assert.equal(dag(s.since), begin);
  assert.deepEqual(hier("k"), [60, 200], "de oudere mail erbij, en wat je weggooide komt niet terug");
  s = await kies({ days: 30, periode: "30d" }); assert.deepEqual(hier("k"), [60, 200], "korter gooit niets weg");
  kpn.imap.appendMessage("INBOX", [], new Date(), mailtje("k1", "Net binnen")); await kies({}); assert.deepEqual(hier("k"), [1, 60, 200], "nieuwe mail komt gewoon");
  s = await kies({ days: 0, periode: "alles" }); assert.deepEqual([s.periode, s.since], ["alles", null]); assert.deepEqual(hier("k"), [1, 60, 200, 1000]);
  const st = Object.values((stand(id) as unknown as { boxes: Record<string, { lowUid?: number; tot?: number }> }).boxes); assert.ok(st.every((b) => b.lowUid === 1 && b.tot === undefined), JSON.stringify(st));
});

test("Gmail: dezelfde regels, en een app van voor deze keuze werkt nog", async () => {
  let r = await gmail({ days: 30 }); assert.equal(r.scope?.periode ?? (await good("GET", "/api/gmail")).scope.periode, "30d"); assert.deepEqual(hier("g"), [0]);
  weg("g0"); await gmail({ days: 210, periode: "210d" }); assert.deepEqual(hier("g"), [60, 200]);
  await gmail({ days: 90, periode: "3m" }); assert.deepEqual(hier("g"), [60, 200]);
  r = await good("GET", "/api/gmail"); assert.deepEqual([r.scope.periode, r.scope.gekozen], ["3m", undefined]);
  await gmail({ days: 0 }); assert.deepEqual(hier("g"), [60, 200, 1000]); assert.equal((await good("GET", "/api/gmail")).scope.periode, "alles");
  assert.equal(gmailImap.getMailbox(ALL).messages.length, 4, "bij Gmail verandert niets");
});

test("de schatting telt alleen wat er nog bij komt, en haalt zelf niets op", async () => {
  await kies({ days: 90, periode: "3m" }); await gmail({ days: 90, periode: "3m" });
  const n = db.prepare("SELECT COUNT(*) FROM messages").pluck().get();
  let s = await good("POST", `/api/mail-kopie/${id}/schatting`, { days: 365, periode: "1j" }); assert.equal(s.mails, 1); assert.ok(s.bytes > 100 && s.bytes < 2000, String(s.bytes)); assert.ok(s.vrij > 0);
  s = await good("POST", `/api/mail-kopie/${id}/schatting`, { days: 0, periode: "alles" }); assert.equal(s.mails, 2);
  s = await good("POST", `/api/mail-kopie/${id}/schatting`, { days: 7, periode: "7d" }); assert.deepEqual([s.mails, s.bytes], [0, 0]);
  s = await good("POST", "/api/gmail/schatting", { scope: { days: 0, periode: "alles", label: "" } }); assert.equal(s.mails, 2);
  assert.equal((await call("POST", "/api/gmail/schatting", { password: "helemaal-fout", scope: { days: 0, label: "" } })).statusCode, 400);
  assert.equal(db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), n);
});
