/** De winkel met stijlen: los uitgeven met een handtekening, ophalen als iemand een stijl kiest, vanzelf bijwerken, en niets aannemen wat niet van ons is. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-winkel-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "winkel.test"; process.env.MAIL_FROM = "owner@winkel.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { stijlRonde, stijlnamen } = await import("../src/stijlen/index.js");
const { bron, inWinkel, kijk, pakketUit } = await import("../src/stijlen/winkel.js");
const { leesMap, mappen, uitgegeven } = await import("../src/stijlen/pakket.js");
const { stijlwinkel } = await import("./helpers/stijlwinkel.js");
const { maakSleutel } = await import("./helpers/uitgaven.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, winkel: Awaited<ReturnType<typeof stijlwinkel>>;
const vraag = (method: "GET" | "PUT" | "POST", url: string, payload?: object) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
const kies = async (skin: string | null) => { const r = await vraag("PUT", "/api/settings/thema", { skin }); return r.statusCode === 200 ? r.json().thema : r; };
const plank = async (id: string) => { const { stijlen, dicht } = (await vraag("GET", "/api/stijlen")).json(); return { ...stijlen.find((s: { id: string }) => s.id === id), dicht }; };
const versie = (id: string) => db.prepare("SELECT versie FROM stijlen WHERE id = ?").pluck().get(id);
const tot = async (goed: () => unknown) => { for (let i = 0; i < 100 && !goed(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(goed()); };

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); winkel = await stijlwinkel(); });
after(async () => { winkel.dicht(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een stijl die alleen in de winkel ligt staat op de plank, en komt in de cloud zodra iemand hem kiest", async () => {
  winkel.geefUit("proef");
  const s = await plank("proef"); assert.equal(s.heeft, false); assert.equal(s.versie, 1); assert.equal(s.over, "Een stijl om te proeven."); assert.equal(versie("proef"), undefined);
  const plaatje = await vraag("GET", s.beelden.vandaag); assert.equal(plaatje.statusCode, 200); assert.equal(plaatje.headers["content-type"], "image/webp"); assert.match(plaatje.headers["cache-control"] as string, /immutable/);
  assert.equal((await app.inject({ url: s.beelden.vandaag })).statusCode, 404, "alleen wie is ingelogd laat de cloud iets ophalen");
  assert.equal((await vraag("GET", s.beelden.vandaag.replace("vandaag.webp", "stijl.css"))).statusCode, 404); assert.equal((await app.inject({ url: `${s.pad}/stijl.css` })).statusCode, 404, "nog niet in de cloud");
  const t = await kies("proef"); assert.equal(t.skin, "proef"); assert.equal(t.pakket.pad, s.pad); assert.equal(versie("proef"), 1);
  const css = await app.inject({ url: `${s.pad}/stijl.css` }); assert.equal(css.statusCode, 200); assert.match(css.body, /data-skin=proef/);
  assert.equal((await plank("proef")).heeft, true); assert.equal(winkel.st.vragen.filter((v) => v === "proef-1.json").length, 1, "één keer ophalen is genoeg");
});

test("een nieuwe versie komt vanzelf mee voor wie de stijl gebruikt, of pas als je dat zegt", async () => {
  winkel.geefUit("proef", { versie: 2, nieuw: { nl: "De knoppen zijn ronder.", en: "Rounder buttons." } }, "--hoek-knop: 20px;"); await kijk(0);
  const regel = (aan: boolean) => vraag("PUT", "/api/beleid", { id: "stijlen-bijwerken", stand: "verplicht", waarde: aan });
  assert.equal((await regel(false)).statusCode, 200); await vraag("GET", "/api/me"); const s = await plank("proef"); assert.equal(s.versie, 1); assert.deepEqual(s.nieuwer, { versie: 2, nieuw: "De knoppen zijn ronder." });
  winkel.st.vragen.length = 0; winkel.vergeet(); await stijlRonde(); assert.deepEqual(winkel.st.vragen, [], "uit: de cloud kijkt niet uit zichzelf");
  assert.equal((await regel(true)).statusCode, 200); await stijlRonde(); assert.deepEqual(winkel.st.vragen, ["stijlen.json"]);
  await vraag("GET", "/api/me"); await tot(() => versie("proef") === 2);
  const { pakket } = (await vraag("GET", "/api/me")).json().user.thema; assert.equal(pakket.versie, 2); assert.match((await app.inject({ url: `${pakket.pad}/stijl.css` })).body, /--hoek-knop: ?20px/); assert.equal((await plank("proef")).nieuw, "De knoppen zijn ronder.");
  // Een lijst van gisteren zet niets terug, en van een stijl die bij de cloud zit telt ook de hoogste versie.
  winkel.geefUit("proef"); await kijk(0); assert.equal((await plank("proef")).versie, 2); assert.equal((await plank("proef")).nieuwer, undefined);
  winkel.geefUit("atlas", { versie: 99, naam: "Atlas" }); await kijk(0); assert.equal((await plank("atlas")).nieuwer.versie, 99); assert.equal((await vraag("POST", "/api/stijlen/atlas")).json().stijl.versie, 99); assert.equal((await kies("atlas")).pakket.versie, 99);
});

test("wat niet van ons is of niet klopt komt er niet in, en zonder winkel werkt alles door met wat er is", async () => {
  // Een pakket met een andere inhoud dan in de lijst staat.
  const u = winkel.geefUit("vals"); winkel.bestanden.set(u.bestand, winkel.bestanden.get("proef-1.json")!); await kijk(0);
  const r = await kies("vals"); assert.equal(r.statusCode, 424); assert.match(r.json().error, /niet op te halen/); assert.equal(versie("vals"), undefined); assert.equal((await vraag("GET", "/api/me")).json().user.thema.skin, "atlas", "je oude stijl blijft");
  // Een stijl die meer kan dan deze cloud tekent, staat er pas na een nieuwe versie van de cloud.
  winkel.geefUit("later", { bouwstenen: 99 }); await kijk(0); assert.equal(inWinkel("later"), undefined);
  // Een lijst met een vreemde handtekening telt niet; wat er al stond blijft.
  const goed = bron.sleutels; bron.sleutels = [{ ...goed[0], n: goed[0].n.replace(/^.{8}/, "AAAAAAAA") }]; winkel.geefUit("vreemd"); await kijk(0); assert.equal(inWinkel("vreemd"), undefined); assert.ok(inWinkel("proef")); bron.sleutels = goed;
  winkel.vergeet(); winkel.st.stuk = true; const s = await plank("proef"); assert.equal(s.dicht, true); assert.equal(s.heeft, true); assert.equal((await kies("proef")).pakket.versie, 2); assert.equal((await kies("nieuw")).statusCode, 424);
  winkel.st.stuk = false; winkel.vergeet(); assert.equal((await kies("bestaatniet")).statusCode, 404); assert.equal((await kies("Fout!")).statusCode, 400);
});

test("de eigenaar kan een stijl uit de winkel voor iedereen kiezen; de cloud haalt hem dan zelf op", async () => {
  await kies(null); winkel.geefUit("samen", { naam: "Voor samen" }); await kijk(0); assert.ok(stijlnamen().some(([id, naam]) => id === "samen" && naam === "Voor samen"));
  assert.equal((await vraag("PUT", "/api/beleid", { id: "skin", stand: "verplicht", waarde: "samen" })).statusCode, 200); await vraag("GET", "/api/me"); await tot(() => versie("samen") === 1);
  const { thema } = (await vraag("GET", "/api/me")).json().user; assert.equal(thema.skinVast, "cloud"); assert.equal(thema.pakket.id, "samen"); await vraag("PUT", "/api/beleid", { id: "skin", stand: "vrij" });
});

test("uitgeven: elk pakket los, een lijst met onze handtekening, en een versie die al uit is verandert niet meer", async () => {
  const uit = path.join(tmp, "uit"), sleutel = maakSleutel(tmp, "winkel"), geef = () => spawnSync("bash", ["scripts/stijlen-uitgeven.sh", uit], { encoding: "utf8", env: { ...process.env, PROEF: "1", ANDROID_SLEUTEL: sleutel.geheim, EIGEN_CERTIFICAAT: sleutel.cert } });
  const r = geef(); assert.equal(r.status, 0, r.stderr); const ids = mappen("stijlen"); assert.equal(fs.readFileSync(path.join(uit, "nieuw.txt"), "utf8").trim().split("\n").length, ids.length);
  // De cloud neemt aan wat het echte script maakt.
  const was = bron.sleutels; bron.sleutels = [sleutel.open]; winkel.bestanden.clear(); for (const f of fs.readdirSync(uit)) winkel.bestanden.set(f, fs.readFileSync(path.join(uit, f))); winkel.vergeet(); await kijk(0);
  for (const id of ids) { assert.equal(inWinkel(id)?.pad, uitgegeven(leesMap("stijlen", id)).pad); assert.equal((await pakketUit(id))?.pad, inWinkel(id)?.pad); } bron.sleutels = was;
  // Nog eens uitgeven zonder wijziging voegt niets toe; een andere inhoud met hetzelfde nummer mag niet.
  fs.copyFileSync(path.join(uit, "stijlen.json"), path.join(uit, "nu.json")); assert.equal(geef().status, 0); assert.equal(fs.readFileSync(path.join(uit, "nieuw.txt"), "utf8"), "");
  const nu = JSON.parse(fs.readFileSync(path.join(uit, "nu.json"), "utf8")); nu.lijst = nu.lijst.replace(/"som":"[0-9a-f]{8}/, '"som":"00000000'); fs.writeFileSync(path.join(uit, "nu.json"), JSON.stringify(nu)); const nee = geef(); assert.notEqual(nee.status, 0); assert.match(nee.stderr, /Zet versie hoger/);
});

test("een voorstel dat een stijl wijzigt zonder hogere versie valt op", () => {
  const map = path.join(tmp, "repo"), stijl = path.join(map, "stijlen/atlas/stijl.json"), git = (...a: string[]) => assert.equal(spawnSync("git", ["-c", "user.name=p", "-c", "user.email=p@p", ...a], { cwd: map }).status, 0, a.join(" "));
  fs.mkdirSync(map); fs.cpSync("stijlen", path.join(map, "stijlen"), { recursive: true }); git("init", "-qb", "main"); git("add", "."); git("commit", "-qm", "a"); git("checkout", "-qb", "b");
  const kijkNa = () => spawnSync(process.execPath, [path.resolve("scripts/stijlen.mjs"), "nagaan", "main"], { cwd: map, encoding: "utf8", env: { ...process.env, STIJLEN_MAP: path.join(map, "stijlen") } });
  assert.equal(kijkNa().status, 0); fs.appendFileSync(path.join(map, "stijlen/atlas/stijl.css"), "\n"); git("commit", "-qam", "b"); const r = kijkNa(); assert.equal(r.status, 1); assert.match(r.stderr, /atlas is gewijzigd/);
  const j = JSON.parse(fs.readFileSync(stijl, "utf8")); fs.writeFileSync(stijl, JSON.stringify({ ...j, versie: j.versie + 1 })); git("commit", "-qam", "c"); assert.equal(kijkNa().status, 0);
});
