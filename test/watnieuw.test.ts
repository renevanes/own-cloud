/** Wat is er nieuw (src/watnieuw): het log per versie, wat er nog moet komen, en wanneer je cloud een versie kreeg. Ook als GitHub niet antwoordt. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-watnieuw-"));
const versies = (van: number, tot: number) => Array.from({ length: tot - van + 1 }, (_, i) => ({ version: `1.${tot - i}`, date: "2026-12-01", changes: [`Verbetering ${tot - i}.`, ...((tot - i) % 10 ? [] : ["Zoeken vindt nu ook een café."])] }));
fs.writeFileSync(path.join(tmp, "log.json"), JSON.stringify(versies(1, 300)));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), EIGEN_VERSION: "1.300", EIGEN_VERSIELOG_BESTAND: path.join(tmp, "log.json"), MAIL_DOMAINS: "nieuw.test", MAIL_FROM: "owner@nieuw.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { eigenLog, haalNieuw, keur, versielog } = await import("../src/watnieuw/log.js");
const { opCloud } = await import("../src/watnieuw/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, antwoord = { status: 200, tekst: "" }, gevraagd = 0;
const github = http.createServer((_, res) => { gevraagd++; res.statusCode = antwoord.status; res.end(antwoord.tekst); });
const vraag = async (q = "") => { const r = await app.inject({ url: `/api/watnieuw${q}`, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, ...r.json() }; };
const nieuwste = (tot = "1.400") => versielog(db, tot)[0].version;

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); await new Promise<void>((r) => github.listen(0, "127.0.0.1", r)); process.env.EIGEN_VERSIELOG = `http://127.0.0.1:${(github.address() as AddressInfo).port}/log.json`; });
after(async () => { github.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het log dat bij deze uitgave hoort is te lezen, en gaat mee in het image", () => {
  const echt = keur(JSON.parse(fs.readFileSync("changelog.json", "utf8")));
  assert.ok(echt.length > 300 && echt.every((v) => v.date && v.changes.length)); assert.equal(echt.at(-1)!.version, "1.0");
  assert.match(fs.readFileSync("Dockerfile", "utf8"), /^COPY .*\bchangelog\.json\b.* \.\/$/m);
});

test("wat van buiten komt wordt nagekeken: verkeerde regels vallen weg, een datum wordt nooit verzonnen", () => {
  assert.throws(() => keur({ version: "1.1" }));
  assert.deepEqual(keur([null, { version: "abc" }, { version: "1.9", date: "gisteren", changes: ["a", 3, ""] }, { version: "1.10", date: "2026-10-09" }, { version: "1.10", date: "2026-10-10" }, { version: "1.8", date: "2026-13-45", changes: "x" }]),
    [{ version: "1.10", date: "2026-10-09", changes: [] }, { version: "1.9", date: null, changes: ["a"] }, { version: "1.8", date: null, changes: [] }]);
  assert.deepEqual(keur([{ version: "1.7", date: "2026-12-01", changes: ["Bij Profiel zie je wat je zelf anders koos.", "Mail opent sneller."], plek: ["#instellingen/profiel", "geen-scherm"] }]),
    [{ version: "1.7", date: "2026-12-01", changes: ["Bij Profiel zie je wat je zelf anders koos.", "Mail opent sneller."], plek: ["#instellingen/profiel", null] }]);
  assert.equal(keur([{ version: "1.6", date: "2026-12-01", changes: ["Zoeken is sneller."] }])[0].plek, undefined, "een oude versie zonder plek blijft leesbaar");
});

test("een versie die nog moet komen: niet bereikbaar, nog niet compleet, en daarna alle overgeslagen versies", async () => {
  const stil = console.warn, gezegd: string[] = []; console.warn = (...a) => { gezegd.push(a.join(" ")); };
  try {
    const adres = process.env.EIGEN_VERSIELOG; process.env.EIGEN_VERSIELOG = "http://127.0.0.1:1/log.json"; await haalNieuw(db, "1.305", ["1.300"], true); assert.equal(nieuwste(), "1.300"); process.env.EIGEN_VERSIELOG = adres;
    for (const a of [{ status: 500, tekst: "" }, { status: 200, tekst: "<html>" }, { status: 200, tekst: JSON.stringify(versies(1, 304)) }]) { antwoord = a; await haalNieuw(db, "1.305", ["1.300"], true); assert.equal(nieuwste(), "1.300"); }
    assert.equal(gezegd.length, 4); assert.match(gezegd[3], /versie 1\.305 staat er nog niet in/);
  } finally { console.warn = stil; }
  antwoord = { status: 200, tekst: JSON.stringify(versies(1, 310)) }; await haalNieuw(db, "1.305", ["1.301", "1.298", "1.300-dev"], true);
  assert.deepEqual(versielog(db, null).slice(0, 6).map((v) => v.version), ["1.305", "1.304", "1.303", "1.302", "1.301", "1.300"]); assert.equal(versielog(db, null).length, 305);
  // Een server op een oudere versie heeft zelf minder: ook wat hij mist gaat mee.
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'versielog_nieuw'").pluck().get() as string).map((v: any) => v.version), ["1.305", "1.304", "1.303", "1.302", "1.301", "1.300", "1.299"]);
  const keer = gevraagd; await haalNieuw(db, "1.305", ["1.300"], true); assert.equal(gevraagd, keer, "wat we al weten halen we niet nog eens op");
  assert.equal(versielog(db, "1.300-dev")[0].version, "1.300"); assert.equal(eigenLog().length, 300);
});

test("wanneer je cloud een versie kreeg: alleen wat is bijgehouden", () => {
  const u = (versie: string, van: string | null, ok: boolean, klaar: number, extra = {}) => ({ versie, van, ok: Number(ok), begon: klaar - 10, klaar, terug: null, teruggezet: ok ? 0 : null, ...extra });
  const l = [u("1.300", "1.295", true, 900), u("1.300", "1.295", false, 800, { teruggezet: 1 }), u("1.295", "1.296", true, 700, { terug: 1 }), u("1.296", "1.295", true, 600), u("1.295", "1.290", true, 500), u("1.294", "1.290", false, 400)];
  assert.deepEqual(opCloud("1.300", l), { sinds: 900, mis: { op: 800, teruggezet: true } });
  assert.deepEqual(opCloud("1.298", l), { sinds: 900, met: "1.300" }); assert.deepEqual(opCloud("1.296", l), { sinds: 600 }); assert.deepEqual(opCloud("1.295", l), { sinds: 500, terug: 700 });
  assert.deepEqual(opCloud("1.294", l), { sinds: 500, met: "1.295", mis: { op: 400, teruggezet: null } }); assert.deepEqual(opCloud("1.290", l), { al: 390 });
  // Van voor het bijhouden, zonder beginversie, of nooit bijgewerkt: dan weten we het niet.
  assert.deepEqual(opCloud("1.280", [u("1.281", null, true, 100)]), {}); assert.deepEqual(opCloud("1.300", []), {});
});

test("het scherm: in stukken, zoeken zonder accenten, en niets nieuwers dan wat er draait", async () => {
  const een = await vraag(); assert.deepEqual([een.code, een.cloud, een.aantal, een.meer, een.lijst.length, een.lijst[0].versie, een.lijst[0].datum], [200, "1.300", 300, true, 60, "1.300", "2026-12-01"]);
  assert.equal(een.servers, undefined); assert.equal(een.lijst[0].cloud, undefined); // één losse server houdt geen updates bij
  let alles = een.lijst, r = een; while (r.meer) { r = await vraag(`?voor=${alles.at(-1).versie}`); alles = alles.concat(r.lijst); } assert.deepEqual([alles.length, new Set(alles.map((v: any) => v.versie)).size, alles.at(-1).versie], [300, 300, "1.1"]);
  assert.equal((await vraag("?zoek=CAFE")).aantal, 30); assert.equal((await vraag("?zoek=1.42%20verbetering")).lijst[0].versie, "1.42"); assert.equal((await vraag("?zoek=1.123")).aantal, 1); assert.equal((await vraag("?zoek=bestaatniet")).aantal, 0);
  assert.equal((await vraag("?voor=x")).code, 400); assert.equal((await vraag("?aantal=61")).code, 400); assert.equal((await app.inject({ url: "/api/watnieuw" })).statusCode, 401);
});

test("wanneer deze cloud de versie kreeg, en of jij nieuwe dingen wilt aanwijzen", async () => {
  const een = await vraag();
  assert.equal(een.wijzen, true);
  assert.equal(typeof een.lijst[0].kwam, "number");
  assert.ok(een.lijst[0].kwam > Date.parse("2026-12-30T00:00:00Z"), "de klok begint als deze cloud de versie kreeg, niet op de dag dat hij uitkwam");
  assert.equal(een.lijst[0].datum, "2026-12-01");
  const eerst = een.lijst[0].kwam;
  assert.equal((await vraag()).lijst[0].kwam, eerst, "opnieuw kijken zet de klok niet terug");
  const uit = await app.inject({ method: "PUT", url: "/api/watnieuw/wijzen", headers: { authorization: `Bearer ${token}` }, payload: { aan: false } });
  assert.equal(uit.statusCode, 200); assert.equal(uit.json().wijzen, false); assert.equal((await vraag()).wijzen, false);
  const aan = await app.inject({ method: "PUT", url: "/api/watnieuw/wijzen", headers: { authorization: `Bearer ${token}` }, payload: { aan: true } });
  assert.equal(aan.json().wijzen, true); assert.equal((await vraag()).wijzen, true);
  assert.equal((await app.inject({ method: "PUT", url: "/api/watnieuw/wijzen", payload: { aan: false } })).statusCode, 401);
});
