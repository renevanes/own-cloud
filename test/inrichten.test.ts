/** Je werkomgeving instellen: wie ziet welke keuze, en wat doen de lagen erboven (src/inrichten). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-inrichten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "inrichten.test"; process.env.MAIL_FROM = "owner@inrichten.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { bewaar, lees, stilOp } = await import("../src/meldingen/instellingen.js");
const { zetBeleid } = await import("../src/beleid/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, id: number;
const call = async (method: string, url: string, payload?: unknown, token = owner, code = 200) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as object, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json();
};
type Stap = { id: string; waar: string; stand: string; door?: string; nu?: string; gekozen?: unknown };
const stappen = async (token = owner): Promise<Stap[]> => (await call("GET", "/api/inrichten", undefined, token)).stappen;
const stap = async (naam: string, token = sanne) => (await stappen(token)).find((s) => s.id === naam)!;
const opLijst = async (token: string) => (await call("GET", "/api/doen", undefined, token)).items.some((d: { id: string }) => d.id === "mij:inrichten");

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  id = (await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een gebruiker ziet zijn eigen keuzes, de eigenaar ook die van de cloud, en een beheerder die van zijn groep", async () => {
  assert.ok((await stappen(sanne)).every((s) => s.waar === "mij")); assert.ok((await stappen()).some((s) => s.id === "afspraken" && s.waar === "cloud"));
  assert.ok(!(await stappen()).some((s) => s.id === "profiel"), "één losse server: niets te kiezen");
  runtime.enabled = true;
  try {
    assert.equal((await stap("profiel", owner)).stand, "open"); assert.equal(await stap("profiel"), undefined);
    setSetting("plaats_voorkeur", JSON.stringify({ profiel: "veilig" })); const p = await stap("profiel", owner); assert.deepEqual([p.stand, p.nu], ["klaar", "Extra veilig"]);
    setSetting("dienst_report", "{}"); assert.deepEqual([(await stap("profiel", owner)).stand, (await stap("profiel", owner)).door], ["vast", "dienst"]);
  } finally { runtime.enabled = false; setSetting("dienst_report", ""); setSetting("plaats_voorkeur", ""); }
  const g = await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: 1 }, { id, beheer: true }] }); assert.equal((await stap(`groep-${g.id}`)).waar, "groep");
});

test("kiezen werkt meteen door in meldingen en het beginscherm", async () => {
  assert.equal(await opLijst(sanne), true);
  await call("PUT", "/api/inrichten", { id: "rust", waarde: "avond" }, sanne);
  const i = await call("GET", "/api/meldingen/instellingen", undefined, sanne); assert.deepEqual([i.stil.aan, i.stil.van, i.stil.tot, i.stilVast], [true, "19:00", "08:00", false]);
  assert.deepEqual([(await stap("rust")).stand, (await stap("rust")).gekozen], ["klaar", "avond"]);
  await call("PUT", "/api/meldingen/instellingen", { stil: { van: "20:30" } }, sanne); assert.equal((await stap("rust")).nu, "Zelf ingesteld");
  assert.equal((await call("PUT", "/api/inrichten", { id: "startscherm", waarde: "mail" }, sanne)).indeling.start, "mail"); assert.equal((await call("GET", "/api/me", undefined, sanne)).indeling.start, "mail");
  await call("PUT", "/api/inrichten", { id: "vrij-bezet", waarde: true }, sanne); assert.equal((await stap("vrij-bezet")).gekozen, true);
  await call("PUT", "/api/inrichten", { id: "startscherm", waarde: "nergens" }, sanne, 400); await call("PUT", "/api/inrichten", { id: "uiterlijk", waarde: "x" }, sanne, 400); await call("PUT", "/api/inrichten", { id: "afspraken" }, sanne, 404); await call("PUT", "/api/inrichten", { waarde: "x" }, sanne, 404);
  await call("PUT", "/api/inrichten", {}, sanne); assert.ok((await stappen(sanne)).every((s) => s.id === "tweede-stap" || s.stand === "klaar")); assert.equal((await stap("tweede-stap")).stand, "open"); assert.equal(await opLijst(sanne), true); assert.equal(await opLijst(owner), true);
});

test("de eigenaar vult vooraf in of zet vast; daarna geldt weer wat iemand zelf koos", async () => {
  await call("PUT", "/api/beleid", { id: "rust", stand: "voor", waarde: "nacht" });
  assert.equal(lees(1).stil.van, "22:00"); assert.equal(lees(1).stil.aan, true); assert.equal(lees(id).stil.van, "20:30", "een eigen keuze gaat voor");
  // Iets anders bij Meldingen wijzigen maakt van de vooraf ingevulde uren geen eigen keuze.
  await call("PUT", "/api/meldingen/instellingen", { tonen: "niets" }); await call("PUT", "/api/beleid", { id: "rust", stand: "voor", waarde: "avond" }); assert.equal(lees(1).stil.van, "19:00");

  await call("PUT", "/api/beleid", { id: "rust", stand: "verplicht", waarde: "nacht" }); await call("PUT", "/api/beleid", { id: "startscherm", stand: "verplicht", waarde: "agenda" });
  assert.deepEqual([(await stap("rust")).stand, (await stap("rust")).door, (await stap("rust")).gekozen], ["vast", "cloud", "nacht"]);
  assert.equal(stilOp(lees(id), Date.parse("2026-12-25T22:30:00Z")), true); assert.equal((await call("GET", "/api/me", undefined, sanne)).indeling.start, "agenda");
  await call("PUT", "/api/inrichten", { id: "rust", waarde: "altijd" }, sanne, 403); await call("PUT", "/api/meldingen/instellingen", { stil: { aan: false } }, sanne, 403); await call("PUT", "/api/settings/indeling", { start: "mail" }, sanne, 403);
  await call("PUT", "/api/meldingen/instellingen", { tonen: "niets" }, sanne); await call("PUT", "/api/settings/indeling", { vandaag: null }, sanne);
  for (const x of ["rust", "startscherm"]) await call("PUT", "/api/beleid", { id: x, stand: "vrij" });
  assert.equal(lees(id).stil.van, "20:30"); assert.equal((await call("GET", "/api/me", undefined, sanne)).indeling.start, "mail"); assert.equal(lees(1).stil.aan, false);
});

test("stille uren van voor deze versie tellen als eigen keuze, en terug naar standaard laat ze los", async () => {
  const i = lees(1); db.prepare("INSERT OR REPLACE INTO melding_instellingen (user_id, data, bijgewerkt) VALUES (1,?,0)").run(JSON.stringify({ ...i, stil: { aan: true, van: "23:00", tot: "06:00", dagen: [1] } }));
  zetBeleid("cloud", { rust: { stand: "voor", waarde: "avond" } }); assert.equal(lees(1).stil.van, "23:00");
  bewaar(1, lees(1)); assert.equal(lees(1).stil.van, "23:00");
  await call("POST", "/api/meldingen/standaard", {}); assert.equal(lees(1).stil.van, "19:00"); zetBeleid("cloud", { rust: null });
});
