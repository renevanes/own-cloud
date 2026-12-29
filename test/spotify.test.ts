import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepSpotify } from "./helpers/spotify.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-spotify-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "muziek.test"; process.env.MAIL_FROM = "owner@muziek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { alsBytes } = await import("../src/bytes.js");
const { getUser } = await import("../src/users.js");
const { spotifyAdres } = await import("../src/luisteren/spotifyapi.js");
const { spotifyBackup, spotifyRonde, verschil } = await import("../src/luisteren/spotify.js");
const DAG = 864e5, CLIENT = "0123456789abcdef0123456789abcdef";
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ander: string, nep: Awaited<ReturnType<typeof nepSpotify>>;
const call = (method: string, url: string, payload?: unknown, t: string | null = token) => app.inject({ method: method as any, url, payload: payload as any, headers: t ? { authorization: `Bearer ${t}` } : {} });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const klaar = async () => { for (let i = 0; i < 200; i++) { if (ok(await call("GET", "/api/spotify")).bezig === null) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail("backup blijft lopen"); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); nep = await nepSpotify(); Object.assign(spotifyAdres, { api: `${nep.basis}/v1`, inlog: nep.basis, wacht: async () => {} });
  ander = createToken(getUser(ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id)!);
  nep.lijsten = [{ id: "Lang", naam: "Lange lijst", van: "ik", snap: "a", nummers: Array.from({ length: 120 }, (_, i) => `N${i}`) }, { id: "Vreemd", naam: "Van iemand", van: "zij", snap: "b", nummers: ["X"], verboden: true }, { id: "Klein", naam: "=Klein", van: "ik", snap: "c", nummers: ["A", "A", "B"] }];
  nep.bieb = { tracks: ["L1", "L2", "L3"], shows: ["Mijn Show"], artists: ["Band"] }; nep.geluisterd = ["G1"];
});
after(async () => { nep.sluit(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("verschil telt dubbele nummers los", () => {
  const n = (u: string) => ({ u, n: u, a: "", al: "", d: 0, t: "" }), v = verschil([n("a"), n("a"), n("b")], [n("a"), n("c")]); assert.deepEqual([v.erbij.map((x) => x.u), v.eraf.map((x) => x.u).sort()], [["c"], ["a", "b"]]);
});

test("koppelen met je eigen Client ID: één keer, alleen met de juiste terugkomst, en de sleutel staat nergens leesbaar", async () => {
  ok(await call("GET", "/api/spotify"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { spotify: true } }));
  assert.match(ok(await call("GET", "/api/spotify")).adres, /^https:\/\/.+\/api\/spotify\/terug$/); ok(await call("POST", "/api/spotify/koppel", { clientId: "fout" }), 400);
  const { url } = ok(await call("POST", "/api/spotify/koppel", { clientId: CLIENT })), q = new URL(url).searchParams; assert.deepEqual([q.get("client_id"), q.get("code_challenge_method"), q.get("response_type")], [CLIENT, "S256", "code"]);
  assert.match((await call("GET", "/api/spotify/terug?code=x&state=verzonnen", undefined, null)).body, /lukte niet/); const terug = nep.toestaan(url);
  assert.match((await call("GET", terug, undefined, ander)).body, /lukte niet/, "een ander die ingelogd is kan jouw koppeling niet afmaken"); assert.equal(db.prepare("SELECT COUNT(*) FROM spotify_koppeling").pluck().get(), 0);
  const weer = nep.toestaan(ok(await call("POST", "/api/spotify/koppel", { clientId: CLIENT })).url); assert.match((await call("GET", weer, undefined, null)).body, /Spotify is gekoppeld/); await klaar(); assert.match((await call("GET", weer, undefined, null)).body, /lukte niet/);
  assert.ok(!alsBytes(db.prepare("SELECT sleutel FROM spotify_koppeling").pluck().get() as string).toString("latin1").includes("ververs"));
});

test("de backup: alle bladzijden, wat je niet mag lezen alleen op naam, en de bibliotheek", async () => {
  const o = ok(await call("GET", "/api/spotify")); assert.deepEqual([o.koppeling.naam, o.koppeling.aan, o.koppeling.fout], ["Test", true, null]);
  assert.deepEqual(o.lijsten.map((l: any) => [l.naam, l.aantal, l.inhoud]), [["Lange lijst", 120, 1], ["Van iemand", 1, 0], ["=Klein", 3, 1]]); assert.deepEqual(o.bieb.map((b: any) => [b.soort, b.aantal]), [["tracks", 3], ["artists", 1], ["shows", 1], ["geluisterd", 1]]);
  const l = ok(await call("GET", "/api/spotify/lijst/Lang?vanaf=118&aantal=10")); assert.deepEqual([l.totaal, l.items.map((x: any) => x.n), l.items[0].a, l.versies.length], [120, ["N118", "N119"], "Zangeres, Band", 1]);
  assert.equal(ok(await call("GET", `/api/spotify/lijst/Lang?q=${encodeURIComponent("zàngerés")}`)).totaal, 120, "accenten maken niet uit");
  assert.match((await call("GET", "/api/spotify/lijst/Lang/csv")).body, /\r\n1;N0;Zangeres, Band;Album;3:05;2026-01-02;https:\/\/open.spotify.com\/track\/N0;NL123\r\n/);
  for (const [m, u] of [["GET", "/api/spotify/lijst/Lang"], ["GET", "/api/spotify/lijst/Lang/csv"], ["POST", "/api/spotify/lijst/Lang/terug"]]) ok(await call(m, u, m === "POST" ? {} : undefined, ander), 404); assert.deepEqual(ok(await call("GET", "/api/spotify", undefined, ander)).lijsten, []);
});

test("elke dag: alleen wat veranderde, oude versies blijven en wat weg is blijft bewaard", async () => {
  const nu = Date.now(); nep.gevraagd = []; await spotifyRonde(nu); assert.equal(nep.gevraagd.length, 0, "vandaag is al klaar"); nep.wacht = 2;
  nep.lijsten[2] = { ...nep.lijsten[2], snap: "c2", nummers: ["A", "B", "C"] }; nep.bieb.tracks = ["L4", "L1"]; nep.geluisterd = ["G1", "G2"]; const lang = nep.lijsten.shift()!; await spotifyRonde(nu + DAG + 1000);
  assert.ok(!nep.gevraagd.includes("GET /v1/playlists/Lang/items")); const o = ok(await call("GET", "/api/spotify")); assert.ok(o.lijsten.find((l: any) => l.id === "Lang").weg); assert.deepEqual([o.bieb[0].aantal, o.bieb[0].weg, o.bieb.at(-1).aantal], [2, 2, 2]);
  const k = ok(await call("GET", "/api/spotify/lijst/Klein")); assert.deepEqual([k.items.map((x: any) => x.n), k.versies.map((v: any) => [v.aantal, v.erbij, v.eraf])], [["A", "B", "C"], [[3, 1, 1], [3, 0, 0]]]); assert.deepEqual(ok(await call("GET", `/api/spotify/lijst/Klein?versie=${k.versies[1].id}`)).items.map((x: any) => x.n), ["A", "A", "B"]);
  // Een nieuw kenmerk van Spotify zonder andere inhoud is geen nieuwe versie.
  nep.lijsten[1].snap = "c3"; await spotifyBackup(1, nu + 2 * DAG); assert.equal(ok(await call("GET", "/api/spotify/lijst/Klein")).versies.length, 2); nep.lijsten.unshift(lang);
});

test("terugzetten: een lijst als nieuwe lijst, en verdwenen nummers in je bibliotheek", async () => {
  const r = ok(await call("POST", "/api/spotify/lijst/Lang/terug", {})), nieuw = nep.lijsten.at(-1)!; assert.deepEqual([r.aantal, r.over, nieuw.naam, nieuw.nummers.length, nieuw.nummers[119], nep.lijsten[0].nummers.length], [120, 0, "Lange lijst (teruggezet)", 120, "N119", 120]);
  assert.equal(ok(await call("GET", "/api/spotify/bieb/tracks?weg=true")).totaal, 2); assert.equal(ok(await call("POST", "/api/spotify/bieb/tracks/terug")).aantal, 2); assert.deepEqual(nep.bieb.tracks.slice(0, 2), ["L2", "L3"]); ok(await call("POST", "/api/spotify/bieb/tracks/terug"), 400);
  const alles = (await call("GET", "/api/spotify/alles")).json(); assert.equal(alles.lijsten.length, 3); assert.equal(alles.geluisterd.length, 2);
  // Ook in "Al je gegevens downloaden", zonder de sleutel van Spotify.
  const zip = path.join(tmp, "export.zip"), r2 = await call("GET", "/api/export/download"); assert.equal(r2.statusCode, 200); fs.writeFileSync(zip, r2.rawPayload);
  const uit = JSON.parse(execFileSync("unzip", ["-p", zip, "spotify-backup.json"], { encoding: "utf8", maxBuffer: 1e8 })); assert.deepEqual([uit.lijsten.length, uit.lijsten.find((l: any) => l.id === "Lang").nummers.length], [3, 120]); assert.doesNotMatch(JSON.stringify(uit), /refresh|sleutel/);
});

test("een storing laat de backup staan, en een verlopen koppeling vraagt om opnieuw koppelen", async () => {
  const nu = Date.now() + 5 * DAG; nep.status = 500; await spotifyRonde(nu); let o = ok(await call("GET", "/api/spotify")); assert.match(o.koppeling.fout, /antwoordt nu niet/); assert.equal(o.bieb[0].weg, 0); assert.equal(o.lijsten.filter((l: any) => l.weg).length, 1); nep.status = 0;
  nep.weigerVerversen = true; nep.sleutel = "verlopen"; await spotifyRonde(nu + DAG); o = ok(await call("GET", "/api/spotify")); assert.deepEqual([o.koppeling.aan, o.koppeling.fout], [false, "Spotify vraagt om opnieuw te koppelen"]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE titel = 'Koppel Spotify opnieuw'").pluck().get(), 1); ok(await call("POST", "/api/spotify/backup"), 409); ok(await call("DELETE", "/api/spotify/koppel")); o = ok(await call("GET", "/api/spotify")); assert.equal(o.koppeling, null); assert.equal(o.lijsten.length, 3, "de backup blijft");
});
