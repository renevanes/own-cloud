/** Thema's: elke combinatie is leesbaar, en een keuze komt goed bij je account terecht (web/shared/stijl.js en src/thema.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-thema-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "thema.test"; process.env.MAIL_FROM = "owner@thema.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { THEMAS } = await import("../src/thema.js");
const stijl = await import("../web/shared/stijl.js" as string);
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, id: number;
const call = async (method: string, url: string, payload?: unknown, token = sanne, code = 200) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as object, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json();
};
const kies = (wijziging: object, code = 200) => call("PUT", "/api/settings/thema", wijziging, sanne, code), mijn = async (token = sanne) => (await call("GET", "/api/me", undefined, token)).user.thema;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  id = (await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }, owner)).user.id;
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Wat er op een scherm op elkaar staat: tekst en seinen op elk vlak, en de tekst in een knop. */
function leesbaar(tokens: Record<string, string>, eis: number, wat: string) {
  const vlakken = ["--panel", "--bg", "--sunk"], paren = [...["--text", "--muted", "--accent", "--warn", "--danger"].flatMap((t) => vlakken.map((v) => [t, v])), ["--accent", "--accent-soft"], ["--accent", "--accent-ink"], ["--warn", "--warn-soft"], ["--danger", "--danger-soft"], ["--text", "--accent-soft"]];
  for (const [a, b] of paren) { const c = stijl.contrast(tokens[a], tokens[b]); assert.ok(c >= eis, `${wat}: ${a} op ${b} is ${c.toFixed(2)}`); }
  assert.ok(stijl.contrast("#ffffff", tokens["--merk"]) >= 4.5, `${wat}: wit op het beeldmerk`);
}

test("elk thema is leesbaar in licht, donker en zwart, ook met een eigen kleur en achtergrond", () => {
  const kleuren = [undefined, "#000000", "#ffffff", "#808080", "#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ffcc00", "#0c6b4e", "#b02a6b", "#123456"];
  for (const [thema] of THEMAS) for (const kleur of kleuren) for (const tint of [undefined, "neutraal", "zacht", "vol"]) for (const soort of ["licht", "donker", "zwart"])
    leesbaar(stijl.voorbeeld({ thema, kleur, tint }, soort, null), thema === "contrast" ? 7 : 4.5, `${thema} ${kleur ?? ""} ${tint ?? ""} ${soort}`);
});

test("standaard laat alles zoals het was, en de huisstijl blijft gelden", () => {
  for (const k of [{}, null, { thema: "standaard" }, { thema: "bestaatniet" }, { kleur: "rood", tint: "thema" }]) assert.equal(stijl.maakStijl(k, "#1f5fbf"), null);
  // Alleen andere hoeken: dan komen er geen kleuren mee, en blijft die van de cloud staan.
  const rond = stijl.maakStijl({ hoeken: "rond" }, "#1f5fbf").licht; assert.ok(rond["--radius"]); assert.equal(rond["--accent"], undefined);
  assert.equal(stijl.maakStijl({ thema: "zee", kleur: "huis" }, "#1f5fbf").licht["--accent"], "#1f5fbf");
  assert.equal(stijl.maakStijl({ thema: "standaard", kleur: "#6741d9" }, null).licht["--accent"], "#6741d9");
});

test("een nieuw thema staat op alle drie de plekken, en alles wat de webapp kiest mag van de server", async () => {
  const scherm = fs.readFileSync("web/features/thema.js", "utf8"), namen = Object.fromEntries(THEMAS);
  assert.deepEqual(Object.keys(stijl.THEMAS), THEMAS.map(([t]) => t));
  assert.deepEqual(Object.fromEntries([.../NAMEN = \{([^}]+)\}/.exec(scherm)![1].matchAll(/(\w+): "([^"]+)"/g)].map((m) => [m[1], m[2]])), namen);
  for (const thema of Object.keys(stijl.THEMAS)) await kies({ thema });
  for (const [veld, lijst] of [["tint", stijl.TINTEN], ["hoeken", stijl.HOEKEN], ["letter", stijl.LETTERS]] as const) for (const w of lijst) await kies({ [veld]: w === "thema" ? null : w });
  await kies({ thema: null, letter: null, hoeken: null, tint: null }); assert.equal(await mijn(), undefined);
});

test("je keuze staat bij je account; alleen wat je meestuurt verandert, en een ander merkt er niets van", async () => {
  assert.deepEqual((await kies({ thema: "zee" })).thema, { thema: "zee" });
  await kies({ kleur: "#b02a6b", hoeken: "rond" }); assert.deepEqual(await mijn(), { thema: "zee", kleur: "#b02a6b", hoeken: "rond" });
  await kies({ kleur: null }); assert.deepEqual(await mijn(), { thema: "zee", hoeken: "rond" }); assert.equal(await mijn(owner), undefined);
  for (const fout of [{ thema: "paars" }, { kleur: "red" }, { kleur: "#12345;" }, { hoeken: 3 }, { font: "x" }]) await kies(fout, 400);
  assert.deepEqual(await mijn(), { thema: "zee", hoeken: "rond" });
  assert.equal((await app.inject({ method: "PUT", url: "/api/settings/thema", payload: { thema: "zee" } })).statusCode, 401);
});

test("de eigenaar of een groep vult het vooraf in of zet het vast", async () => {
  const zet = (stand: string, waarde?: string) => call("PUT", "/api/beleid", { id: "thema", stand, waarde }, owner);
  await kies({ thema: null, hoeken: null });
  await zet("voor", "bos"); assert.deepEqual(await mijn(), { thema: "bos" });
  await kies({ thema: "inkt", kleur: "#1f5fbf" }); assert.deepEqual(await mijn(), { thema: "inkt", kleur: "#1f5fbf" });
  await zet("verplicht", "zand"); assert.deepEqual(await mijn(), { thema: "zand", vast: "cloud" });
  assert.match((await kies({ thema: "zee" }, 403)).error, /vastgezet/); await call("PUT", "/api/inrichten", { id: "thema", waarde: "zee" }, sanne, 403);
  await zet("vrij"); assert.deepEqual(await mijn(), { thema: "inkt", kleur: "#1f5fbf" }, "wat je zelf koos staat er nog");
  const groep = (await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: 1 }, { id }] }, owner)).id;
  zetBeleid(`groep:${groep}`, { thema: { stand: "verplicht", waarde: "lavendel" } }); assert.deepEqual(await mijn(), { thema: "lavendel", vast: "groep" });
  zetBeleid(`groep:${groep}`, { thema: null });
});

test("ook te kiezen bij je werkomgeving, en weg met het account", async () => {
  const r = await call("PUT", "/api/inrichten", { id: "thema", waarde: "boek" }); assert.deepEqual(r.thema, { thema: "boek" }, "zonder de kleur van het vorige thema");
  const stap = r.stappen.find((s: { id: string }) => s.id === "thema"); assert.deepEqual([stap.stand, stap.gekozen], ["klaar", "boek"]);
  assert.ok(getSetting(`thema:${id}`)); await call("DELETE", `/api/users/${id}`, { confirm: "sanne" }, owner); assert.ok(!getSetting(`thema:${id}`));
});
