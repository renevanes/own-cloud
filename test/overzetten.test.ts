import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak, mailtje } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "overzetten-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "vanes.test", MAIL_FROM: "rene@vanes.test", GMAIL_IMAP_HOST: "127.0.0.1", GMAIL_IMAP_SECURE: "0" });
const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;
const oud = (jaar: number) => new Date(Date.UTC(jaar, 5, 1)), nu = new Date();
const g = hoodiecrow({ plugins: ["ID", "SPECIAL-USE", "X-GM-EXT-1", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"], users: { "rene@gmail.com": { password: "abcdefghijklmnop" } },
  storage: { INBOX: {}, "": { separator: "/", folders: { "[Gmail]": { flags: ["\\Noselect"], folders: { "All Mail": { "special-use": "\\All", messages: [
    { raw: mailtje("g1", "Uit 2019"), internaldate: oud(2019) }, { raw: mailtje("g2", "Ook 2019"), internaldate: oud(2019) }, { raw: mailtje("g3", "Uit 2021"), internaldate: oud(2021) }, { raw: mailtje("g4", "Nu"), internaldate: nu, "X-GM-LABELS": ["\\Inbox"] }] }, Trash: { "special-use": "\\Trash", messages: [{ raw: mailtje("gt", "Weg"), internaldate: nu }] } } } } } } });
await new Promise<void>((r) => g.listen(0, "127.0.0.1", () => r())); process.env.GMAIL_IMAP_PORT = String(g.address().port);
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { clusterHealth } = await import("../src/settingsRoutes.js");

let app: Awaited<ReturnType<typeof buildApp>>, auth: Record<string, string>, kpn: Awaited<ReturnType<typeof fakePostvak>>;
const call = (method: string, url: string, payload?: unknown, headers = auth) => app.inject({ method: method as "GET", url, payload: payload as never, headers });
const good = async (method: string, url: string, payload?: unknown, headers = auth) => { const r = await call(method, url, payload, headers); assert.equal(r.statusCode, 200, r.body); return r.json(); };
/** Vraagt de stand tot het klopt, zoals het scherm doet. */
const tot = async (klopt: (v: any) => boolean) => { let v; for (let i = 0; i < 100; i++) { v = await good("POST", "/api/overzetten/stand", {}); if (klopt(v)) return v; await new Promise((r) => setTimeout(r, 50)); } assert.fail(JSON.stringify(v)); };
const punt = (v: any, id: string) => v.punten.find((p: { id: string }) => p.id === id);

before(async () => {
  kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim" }); process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  app = await buildApp(); setPassword("eerste-wachtwoord");
  auth = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } })).json().token };
});
after(async () => { await app.close(); await kpn.close(); await new Promise((r) => g.close(r)); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Gmail met alleen de laatste 30 dagen: per jaar te zien wat mist, en na alles ophalen is het klaar", async () => {
  await good("PUT", "/api/gmail", { mode: "naast", address: "rene@gmail.com", password: "abcd efgh ijkl mnop", scope: { days: 30, label: "" } });
  await good("POST", "/api/gmail/sync?wait=1", {});
  let v = await tot((x) => x.bronnen[0].telling?.klaar); const jaar = nu.getUTCFullYear();
  assert.deepEqual(v.bronnen[0].telling.jaren, [{ jaar, totaal: 1, hier: 1 }, { jaar: 2021, totaal: 1, hier: 0 }, { jaar: 2019, totaal: 2, hier: 0 }]);
  assert.deepEqual([v.bronnen[0].telling.totaal, v.bronnen[0].telling.hier], [4, 1]); assert.ok(v.bronnen[0].telling.bytes > 0); assert.ok(v.vrij > 0);
  assert.deepEqual([punt(v, "mail:gmail").af, punt(v, "mail:gmail").zelf], [false, true]); assert.ok(!JSON.stringify(v).includes("abcdefgh"));
  // Zo laten kan ook, en weer terug.
  assert.equal(punt(await good("PUT", "/api/overzetten/af", { id: "mail:gmail", af: true }), "mail:gmail").af, true);
  assert.equal(punt(await good("PUT", "/api/overzetten/af", { id: "mail:gmail", af: false }), "mail:gmail").af, false);

  await good("PUT", "/api/gmail", { scope: { days: 0, label: "" } }); await good("POST", "/api/gmail/sync?wait=1", {});
  v = await tot((x) => x.bronnen[0].telling?.hier === 4);
  assert.deepEqual([v.bronnen[0].telling.bytes, punt(v, "mail:gmail").af, punt(v, "mail:gmail").zelf], [0, true, false]);
});

test("een ander postvak: alle mappen tellen mee, prullenbak en ongewenst niet", async () => {
  const id = (await good("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added, bron = (v: any) => v.bronnen.find((s: { id: string }) => s.id === id);
  let v = await tot((x) => bron(x).telling); assert.deepEqual([bron(v).telling.totaal, bron(v).telling.hier], [4, 0], "verbonden maar nog niets opgehaald");
  await good("PATCH", `/api/mail-kopie/${id}`, { on: true, days: 30, folder: "" }); await good("POST", `/api/mail-kopie/${id}/nu?wait=1`, {});
  v = await tot((x) => bron(x).telling.klaar && bron(x).telling.hier === 2); assert.equal(punt(v, `mail:${id}`).af, false);
  await good("DELETE", `/api/mail-kopie/${id}`); v = await good("POST", "/api/overzetten/stand", {}); assert.equal(punt(v, `mail:${id}`), undefined);
});

test("de lijst: agenda en foto's vink je zelf af, de back-up volgt uit de cloud, en een gezinslid ziet alleen het eigen deel", async () => {
  let v = await good("PUT", "/api/overzetten/af", { id: "fotos", af: true }); assert.equal(punt(v, "fotos").af, true); assert.equal(punt(v, "backup"), undefined);
  assert.equal((await call("PUT", "/api/overzetten/af", { id: "iets", af: true })).statusCode, 404);
  clusterHealth.info = () => ({ stores: [{ name: "a", purpose: "replica", lag: 0 }] }) as never;
  try {
    assert.equal(punt(await good("POST", "/api/overzetten/stand", {}), "backup").af, false);
    assert.equal((await call("PUT", "/api/overzetten/af", { id: "backup", af: true })).statusCode, 404);
    clusterHealth.info = () => ({ stores: [{ name: "b", purpose: "backup", lag: 0 }] }) as never; assert.equal(punt(await good("POST", "/api/overzetten/stand", {}), "backup").af, true);
  } finally { delete clusterHealth.info; }
  await good("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord", invite: false });
  const sanne = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-wachtwoord" } })).json().token };
  v = await good("POST", "/api/overzetten/stand", {}, sanne); assert.deepEqual([v.owner, v.bronnen, v.punten.map((p: { id: string }) => p.id), punt(v, "fotos").af], [false, [], ["agenda", "contacten", "fotos", "bestanden", "lijstjes"], false]);
  assert.equal((await call("PUT", "/api/overzetten/af", { id: "mail:gmail", af: true }, sanne)).statusCode, 404);
  const eigenVak = await fakePostvak("sanne@kpnmail.nl", { password: "geheim" }), wasImap = process.env.MAILKOPIE_TEST_IMAP;
  process.env.MAILKOPIE_TEST_IMAP = eigenVak.address;
  try {
    const eigen = (await good("POST", "/api/mail-kopie", { provider: "kpn", address: "sanne@kpnmail.nl", password: "geheim" }, sanne)).added as string;
    v = await good("POST", "/api/overzetten/stand", {}, sanne); assert.equal(v.bronnen[0].id, eigen); assert.ok(punt(v, `mail:${eigen}`));
    assert.equal((await good("POST", "/api/overzetten/stand", {})).bronnen.some((s: { id: string }) => s.id === eigen), false, "de eigenaar ziet het postvak van een lid niet");
    await good("DELETE", `/api/mail-kopie/${eigen}`, {}, sanne);
  } finally { process.env.MAILKOPIE_TEST_IMAP = wasImap; await eigenVak.close(); }
  assert.equal((await call("POST", "/api/overzetten/stand", {}, {})).statusCode, 401);
});
