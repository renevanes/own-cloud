/** Een server die steeds omvalt zoekt zelf een nieuwere versie, en ruimt alleen op wat nog ergens anders staat (src/cluster/redding.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const map = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-redding-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: map, EIGEN_VERSION: "1.0.0.1", EIGEN_RELEASE_URL: `file://${map}/release.json` });
fs.writeFileSync(path.join(map, "release.json"), JSON.stringify({ version: "1.0.0.2", image: "ghcr.io/x/y@sha256:" + "a".repeat(64), rustig: { version: "1.0.0.1", image: "ghcr.io/x/y@sha256:" + "b".repeat(64) } }));
const { onthoudGezond, redJezelf, ruimDubbele, ruimHalveKopieen, TE_VAAK } = await import("../src/cluster/redding.js");
const cfg = { image: {}, providers: {} } as never, MIN = 60_000;
test.after(() => fs.rmSync(map, { recursive: true, force: true }));
const gezond = async (s: Record<string, string>) => { onthoudGezond({ getSetting: (k: string) => s[k] }, map, 1); await new Promise((r) => setTimeout(r, 30)); };
const valOm = async (nu: number) => { let uit: string | null = null; for (let i = 0; i < TE_VAAK; i++) uit = await redJezelf(cfg, map, nu + i * MIN); return uit; };
const verzoek = path.join(map, "update-request.json");

test("na een paar mislukte starts vraagt de server zelf de nieuwere versie aan, zonder de database te openen", async () => {
  const nu = Date.now();
  assert.equal(await valOm(nu), null, "nooit goed gedraaid: afblijven");
  fs.writeFileSync(path.join(map, "updater.json"), "{}");
  await gezond({});
  for (let i = 0; i < TE_VAAK - 1; i++) assert.equal(await redJezelf(cfg, map, nu + i * 30 * MIN), null, "verspreid over uren is gewoon");
  await gezond({});
  assert.equal(await valOm(nu + 600 * MIN), "1.0.0.2");
  assert.equal(JSON.parse(fs.readFileSync(verzoek, "utf8")).version, "1.0.0.2");
  assert.equal(await redJezelf(cfg, map, nu + 605 * MIN), null, "niet bij elke start opnieuw");
  assert.ok(!fs.readdirSync(map).some((f) => f.endsWith(".sqlite")), "de database gaat pas na het terughalen open");
});

test("niet als bijwerken uit staat, op de rustige lijn, of als die versie hier al mislukte", async () => {
  fs.rmSync(verzoek, { force: true });
  const nu = Date.now();
  await gezond({ update_mode: "uit" }); assert.equal(await valOm(nu), null);
  await gezond({ dienst_report: "{}" }); assert.equal(await valOm(nu), null, "de rustige versie draait al");
  fs.writeFileSync(path.join(map, "update-result.json"), JSON.stringify({ id: "x", version: "1.0.0.2", ok: false }));
  await gezond({}); assert.equal(await valOm(nu), null);
  assert.ok(!fs.existsSync(verzoek));
});

test("opruimen: halve kopieën en databases die helemaal in de nieuwe zitten; bij twijfel blijft het staan", async () => {
  const maak = (f: string, rijen: [number, string][]) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const d = new Database(f); d.exec("CREATE TABLE _changelog (seq INTEGER PRIMARY KEY, term INTEGER, ts INTEGER, tbl TEXT, op TEXT, data TEXT)");
    for (const [seq, data] of rijen) d.prepare("INSERT INTO _changelog VALUES (?, 1, 5, 'events', 'I', ?)").run(seq, data);
    d.close();
  };
  const nieuw = path.join(map, "nieuw.sqlite"), o = (n: string) => path.join(map, "orphans", n, "eigen-cloud.sqlite");
  maak(nieuw, [[1, "a"], [2, "b"], [3, "c"]]);
  maak(o("zelfde"), [[1, "a"], [2, "b"]]); maak(o("anders"), [[1, "a"], [2, "ANDERS"]]); maak(o("verder"), [[3, "c"], [4, "d"]]); maak(o("leeg"), []);
  fs.mkdirSync(path.join(map, "orphans/kapot")); fs.writeFileSync(o("kapot"), "geen database");
  assert.deepEqual(await ruimDubbele(map, nieuw), ["zelfde"]);
  assert.deepEqual(fs.readdirSync(path.join(map, "orphans")).sort(), ["anders", "kapot", "leeg", "verder"]);
  for (const n of ["restore-Ab3dE9", "restore-van-mij"]) fs.mkdirSync(path.join(map, n));
  ruimHalveKopieen(map);
  assert.ok(!fs.existsSync(path.join(map, "restore-Ab3dE9")) && fs.existsSync(path.join(map, "restore-van-mij")));
});
