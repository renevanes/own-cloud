/** Gezin buiten het eigen scherm: zoeken, Vandaag, ruimte per persoon, vragen om een onderdeel en vooraf kijken bij Nabestaanden. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gezin-overzicht-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { onderdeelAan, registreerOnderdeel } = await import("../src/gebruik/index.js");
const { dagVan } = await import("../src/gezin/basis.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", noor = "", noorId = 0, els = "", elsId = 0, buur = "", groep = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...headers } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar, code = 200) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const persoon = async (naam: string): Promise<[number, string]> => { const l = naam.toLowerCase(), id = (await doe("POST", "/api/users", { name: naam, localpart: l, password: `${l}-wachtwoord-1`, invite: false })).user.id; return [id, (await doe("POST", "/api/login", { user: l, password: `${l}-wachtwoord-1` })).token]; };
const zoek = async (q: string, token = eigenaar) => ((await doe("GET", `/api/zoeken?q=${encodeURIComponent(q)}`, undefined, token)).groepen.find((g: any) => g.soort === "gezin")?.items ?? []) as { titel: string; sub: string; naar: string }[];

before(async () => {
  registreerOnderdeel({ id: "proefdeel", naam: "Proefdeel", uitleg: "", voor: ["gezin"] });
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "gezin" });
  [noorId, noor] = await persoon("Noor"); [elsId, els] = await persoon("Els"); buur = (await persoon("Buur"))[1];
  groep = (await doe("POST", "/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: elsId, beheer: true }, { id: noorId }], delen: ["calendar"] })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zoeken vindt recepten, briefjes, boodschappen en gegevens, en wat voor ouders is alleen bij ouders", async () => {
  await doe("POST", "/api/gezin/gegevens", { naam: "Huisarts", waarde: "010 1234567", soort: "zorg" }); await doe("POST", "/api/gezin/gegevens", { naam: "Polis huis", waarde: "998877", ouders: true });
  await doe("POST", "/api/gezin/recepten", { naam: "Crêpes", personen: 4, nodig: "200 g bloem" }); await doe("POST", "/api/gezin/boodschappen", { tekst: "bloemkool" }); await doe("POST", "/api/gezin/prikbord", { tekst: "Bloemen voor oma" });
  assert.deepEqual((await zoek("bloem", noor)).map((x) => x.titel), ["Crêpes", "Bloemen voor oma", "bloemkool"]); assert.match((await zoek("crepes"))[0].naar, /^#thuis\/recepten\/[0-9a-f-]{36}$/);
  const arts = (await zoek("huisarts", noor))[0]; assert.match(arts.naar, /^#thuis\/gegevens\//); assert.equal(JSON.stringify(arts).includes("1234567"), false); // het nummer zelf staat pas op het scherm
  assert.equal((await zoek("998877", els)).length, 1); assert.deepEqual(await zoek("998877", noor), []); assert.deepEqual(await zoek("bloem", buur), []);
});

test("Vandaag: het eten en alleen je eigen klusjes; vragen en goedkeuren alleen bij ouders", async () => {
  await doe("PUT", `/api/gezin/weekmenu/${dagVan()}`, { tekst: "Friet" });
  for (const [naam, wie] of [["Afwas", [noorId]], ["Vuilnis", []], ["Belasting", [1]]] as const) await doe("POST", "/api/gezin/klusjes", { naam, ritme: "week", dagen: [], wie, centen: naam === "Afwas" ? 50 : 0, sterren: 0 });
  const van = (t: string) => doe("GET", "/api/gezin/vandaag", undefined, t), kind = await van(noor);
  assert.equal(kind.eten, "Friet"); assert.deepEqual(kind.klusjes.map((k: any) => k.naam), ["Afwas", "Vuilnis"]); assert.deepEqual((await van(els)).klusjes.map((k: any) => k.naam), ["Vuilnis"]);
  await doe("POST", `/api/gezin/klusjes/${kind.klusjes[0].id}/klaar`, { dag: kind.dag, klaar: true }, noor);
  assert.equal((await van(eigenaar)).wacht, 1); assert.equal((await van(noor)).wacht, 0); assert.deepEqual(await van(buur), { gezin: null });
});

test("ruimte en kosten: een ouder ziet zichzelf en de kinderen, de eigenaar iedereen, een kind niets", async () => {
  await doe("PUT", "/api/kosten", { posten: [{ naam: "Domein", bedrag: 8, per: "maand" }] });
  const van = async (t: string) => (await doe("GET", "/api/gezin/ruimte", undefined, t)).mensen;
  const alles = await van(eigenaar); assert.deepEqual(alles.map((m: any) => m.naam).sort(), ["Els", "Noor", alles.find((m: any) => m.id === 1).naam].sort()); assert.ok(alles.every((m: any) => m.bedrag > 0));
  const els1 = await van(els); assert.deepEqual(els1.map((m: any) => m.id).sort(), [noorId, elsId].sort()); assert.ok(els1.every((m: any) => m.bedrag === null)); // kosten alleen als de eigenaar ze laat zien
  setSetting("cost_show_users", "1"); assert.ok((await van(els)).every((m: any) => m.bedrag > 0)); await doe("GET", "/api/gezin/ruimte", undefined, noor, 403);
});

test("een kind vraagt om een onderdeel; een ja zet het aan, een nee geldt een week", async () => {
  const zet = (mag: boolean) => doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "opgroeiend", delen: { proefdeel: mag } }), vraag = (code = 200, t = noor) => doe("POST", "/api/gezin/vragen", { deel: "proefdeel" }, t, code);
  await vraag(404); await zet(false); assert.equal(onderdeelAan("proefdeel", noorId), false); await vraag(404, els);
  const [v] = (await vraag()).vragen; assert.deepEqual([v.soort, v.wat, v.naam], ["onderdeel", "proefdeel", "Proefdeel"]); assert.equal((await vraag()).vragen.length, 1);
  await doe("POST", `/api/gezin/vragen/${v.id}`, { goed: true }, noor, 403); await doe("POST", `/api/gezin/vragen/${v.id}`, { goed: true }, els); assert.equal(onderdeelAan("proefdeel", noorId), true);
  await zet(false); const [w] = (await vraag()).vragen; await doe("POST", `/api/gezin/vragen/${w.id}`, { goed: false }); assert.equal(onderdeelAan("proefdeel", noorId), false); await vraag(409);
  await zet(true); await zet(false); assert.equal((await vraag()).vragen.length, 1); // de ouder dacht er anders over: dan begint het opnieuw
});

test("vooraf kijken wat een nabestaande ziet: alleen jijzelf, ingelogd, en zonder sporen", async () => {
  const PAD = "/d/nabestaanden", { id } = await doe("POST", "/api/nabestaanden", { naam: "Tim <b>", delen: ["notities"], dagen: 7 }); await doe("POST", "/api/notities", { titel: "Voor later", tekst: "x" });
  const eigen = await call("GET", `${PAD}/voorbeeld/${id}`); assert.equal(eigen.statusCode, 303); const cookie = `nabestaande=${eigen.cookies.find((c) => c.name === "nabestaande")!.value}`;
  const kijk = (pad: string, t = eigenaar) => call("GET", PAD + pad, undefined, t, { cookie });
  const begin = await kijk(""); assert.match(begin.body, /Zo ziet Tim &lt;b&gt; het straks/); assert.match(begin.body, /Notities/); assert.match((await kijk("/notities")).body, /Voor later/);
  assert.equal((await kijk("/mail")).statusCode, 404); // niet aangevinkt
  for (const t of [noor, "niets"]) { assert.equal((await kijk("/notities", t)).statusCode, 404); assert.equal((await call("GET", `${PAD}/voorbeeld/${id}`, undefined, t)).statusCode, 404); assert.match((await kijk("", t)).body, /Code van het blad/); }
  const r = db.prepare("SELECT geopend, gevraagd FROM nabestaanden WHERE id=?").get(id) as object; assert.deepEqual({ ...r }, { geopend: null, gevraagd: null });
  await call("POST", `${PAD}/vraag`, "naam=x", eigenaar, { cookie, "content-type": "application/x-www-form-urlencoded" }); assert.equal(db.prepare("SELECT gevraagd FROM nabestaanden WHERE id=?").pluck().get(id), null);
  const klaar = await kijk("/voorbeeld"); assert.equal(klaar.headers.location, "/#instellingen/nabestaanden");
});
