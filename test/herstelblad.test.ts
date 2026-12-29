/**
 * Het herstelblad: met alleen wat erop staat komt op een nieuw toestel alles terug, ook wat je servers niet mogen weten. En een nieuw blad bij een
 * kluis van vroeger: het oude geldt tot je het nieuwe hebt gecontroleerd.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recoverAdminConfig, saveAdminCopy } from "../src/cluster/admin.js";
import { keysFor } from "../src/cluster/config.js";
import { openJson } from "../src/cluster/crypto.js";
import type { StoreConfig } from "../src/cluster/stores.js";
import { codeBeeld, herstelblad } from "../src/console/herstelblad.js";
import { bewaarKluis, bladCode, bladOud, hoofdUit, KLUIS, leesBladCode, noteerBlad, opBlad, openKluis, proefBlad, zoekMetBlad } from "../src/console/herstelsleutel.js";
import { cloudConfig } from "../src/console/nieuwekluis.js";
import { Vault, type AdminConfig } from "../src/console/vault.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "herstelblad-"));
const KLUISBESTAND = path.join(base, "kluis.json");
process.env.EIGEN_CONSOLE_LOCAL = "1"; process.env.EIGEN_VAULT = KLUISBESTAND;
const { buildConsole } = await import("../src/console/server.js");
test.after(() => fs.rmSync(base, { recursive: true, force: true }));

const map = (naam: string): StoreConfig => ({ name: naam, type: "fs", purpose: "replica", dir: path.join(base, naam) });
const s3 = (naam: string, host: string, meer: Partial<StoreConfig> = {}): StoreConfig => ({ name: naam, type: "s3", purpose: "replica", endpoint: `https://${host}`, region: "nl-ams", bucket: `emmer-${naam}`, accessKey: `SLEUTEL-${naam}`, secretKey: `geheim-${naam}-0123456789`, ...meer });
const nieuweKluis = () => cloudConfig({ domain: "blad.test", mailbox: "sanne", appPassword: "mijn-cloud-wachtwoord" });
/** Een kluis van voor dit blad: de herstelsleutel is de hoofdsleutel. */
const vroeger = (): AdminConfig => { const c = nieuweKluis(); delete c.console.herstel; return c; };
const lees = (s: StoreConfig, naam: string) => fs.readFileSync(path.join(s.dir!, naam));
async function beheer() {
  const app = await buildConsole(); let cookie = "";
  const doe = async (method: "GET" | "POST", url: string, payload?: object) => {
    const r = await app.inject({ method, url, payload, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })(), tekst: r.body };
  };
  return { app, doe };
}

test("je servers kennen de sleutel op het blad niet, en de kopie die zij kunnen openen zegt er niets over", async () => {
  const c = nieuweKluis(), blad = c.console.herstel!.sleutel, a = map("servers");
  c.stores = [a]; c.console.herstelNieuw = { herstel: { sleutel: "b".repeat(64), at: 1 }, vraag: 1 };
  assert.notEqual(blad, c.masterKey);
  assert.equal(hoofdUit(blad), c.masterKey, "uit het blad volgt de hoofdsleutel");
  assert.equal(await saveAdminCopy(c), 1); assert.equal(await bewaarKluis(c), 1);
  const open = JSON.stringify(openJson(keysFor(c).manifest!, lees(a, "admin-config.enc"), "admin-config"));
  assert.ok(open.includes("blad.test") && !open.includes(blad) && !open.includes("b".repeat(64)), "zonder de sleutel van het blad");
  assert.equal(openKluis(lees(a, KLUIS), c.masterKey!), null, "met de hoofdsleutel gaat de kluis niet open");
  assert.deepEqual(openKluis(lees(a, KLUIS), blad)!.config, JSON.parse(JSON.stringify(c)));
});

test("met alleen de code op het blad komt op een nieuw toestel alles terug", async () => {
  const c = nieuweKluis(), a = map("weg"), b = map("goed");
  c.stores = [a, b]; c.console.done = true; c.console.wachtwoorden = [{ id: "w1", naam: "Aanbieder", gebruiker: "sanne", wachtwoord: "alleen-in-de-kluis", at: 1 } as never];
  assert.equal(await bewaarKluis(c), 2); await saveAdminCopy(c);
  fs.rmSync(a.dir!, { recursive: true }); // de eerste opslag is er niet meer
  const { app, doe } = await beheer();
  assert.match((await doe("POST", "/api/setup/recover", { blad: "https://voorbeeld.nl", passphrase: "vier losse woorden hier" })).json.error, /geen code van een herstelblad/);
  const r = await doe("POST", "/api/setup/recover", { blad: ` ${bladCode(c)}\n`, passphrase: "vier losse woorden hier" });
  assert.equal(r.status, 200, r.tekst);
  const v = new Vault(KLUISBESTAND); v.unlock("vier losse woorden hier");
  assert.deepEqual([v.config!.masterKey, v.config!.console.herstel!.sleutel, v.config!.console.wachtwoorden![0]!.wachtwoord], [c.masterKey, c.console.herstel!.sleutel, "alleen-in-de-kluis"]);
  assert.equal((await doe("GET", "/api/state")).json.done, true);
  assert.equal((await doe("POST", "/api/vault/forget", { confirm: true })).status, 200);
  await app.close();
});

test("overgetypt, ook als alleen de kopie voor je servers er staat; en een blad van vroeger blijft werken", async () => {
  const c = nieuweKluis(), a = map("oudekopie"); c.stores = [a];
  await saveAdminCopy(c);
  const terug = (await zoekMetBlad(c.console.herstel!.sleutel, a)).config;
  assert.deepEqual([terug.masterKey, terug.console.herstel!.sleutel], [c.masterKey, c.console.herstel!.sleutel]);
  await assert.rejects(zoekMetBlad("c".repeat(64), a), /past niet/);
  const o = vroeger(), m = map("vroeger"); o.stores = [m];
  await saveAdminCopy(o); assert.equal(await bewaarKluis(o), 0, "zonder eigen sleutel geen kopie van de hele kluis");
  const oud = (await zoekMetBlad(o.masterKey!, m)).config;
  assert.deepEqual([oud.masterKey, oud.console.herstel], [o.masterKey, undefined]);
  assert.equal((await recoverAdminConfig(o.masterKey!, m)).domain, "blad.test");
});

test("op het blad staan hooguit twee opslagplaatsen, liefst bij twee bedrijven, en de code is te lezen", async () => {
  const c = nieuweKluis();
  c.stores = [{ ...s3("thuis", "nas.lan"), eigen: "kelder" } as StoreConfig, s3("ams", "s3.nl-ams.scw.cloud"), s3("par", "s3.fr-par.scw.cloud"), s3("up", "abcde.upcloudobjects.com", { prefix: "map/", pathStyle: true })];
  assert.deepEqual(opBlad(c).map((s) => s.name), ["ams", "up"]);
  const code = bladCode(c), { sleutel, stores } = leesBladCode(code);
  assert.equal(sleutel, c.console.herstel!.sleutel);
  assert.deepEqual(stores.map(({ name: _, ...s }) => s), opBlad(c).map(({ name: _, ...s }) => s));
  for (const fout of ["", "EIGENCLOUD1.", "EIGENCLOUD1.{}", 'EIGENCLOUD1.["kort"]', "WIFI:S:thuis;;"]) assert.throws(() => leesBladCode(fout), /geen code/);
  const html = herstelblad(c);
  for (const x of ["emmer-ams", "geheim-up-0123456789", "s3.fr-par.scw.cloud", ...sleutel.match(/.{8}/g)!]) assert.ok(html.includes(x), x);
  assert.ok(!html.includes("geheim-par"), "van de derde staat alleen de plek erop");
  // De code zelf, zoals een camera hem ziet.
  const { default: jsQR } = await import(new URL("../web/kluis/hulp/qrlezer.mjs", import.meta.url).href), svg = codeBeeld(code), n = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]), s = 4, beeld = new Uint8ClampedArray((n * s) ** 2 * 4).fill(255);
  for (const [, x, y, b] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1/g)) for (let py = +y! * s; py < (+y! + 1) * s; py++) for (let px = +x! * s; px < (+x! + +b!) * s; px++) beeld.fill(0, (py * n * s + px) * 4, (py * n * s + px) * 4 + 3);
  assert.equal(jsQR(beeld, n * s, n * s)?.data, code);
});

test("we weten of het blad dat je hebt nog klopt", () => {
  const c = nieuweKluis(); c.stores = [];
  assert.equal(bladOud(c), "geen");
  noteerBlad(c); assert.equal(bladOud(c), null);
  c.stores.push(s3("ams", "s3.nl-ams.scw.cloud")); assert.equal(bladOud(c), "opslag", "de eerste opslag staat er nog niet op");
  noteerBlad(c); assert.equal(bladOud(c), null);
  c.stores.push(s3("up", "abcde.upcloudobjects.com")); assert.equal(bladOud(c), "opslag", "een tweede plek");
  noteerBlad(c); c.stores.push(s3("par", "s3.fr-par.scw.cloud")); assert.equal(bladOud(c), null, "een derde hoeft er niet op");
  c.stores[0]!.secretKey = "vervangen"; assert.equal(bladOud(c), "opslag", "een nieuwe sleutel");
  assert.equal(bladOud(vroeger()), "vroeger");
  const klant = nieuweKluis(); klant.console.dienst = { orderId: "o1" } as never; assert.equal(bladOud(klant), null, "met een pakket is de sleutel genoeg");
});

test("klopt je blad echt: met alleen wat erop staat je instellingen ophalen, zonder iets te veranderen", async () => {
  const c = nieuweKluis(), a = map("proef-a"), b = map("proef-b"); c.stores = [a]; c.console.done = true;
  await bewaarKluis(c);
  const { app, doe } = await beheer(), zin = "vier losse woorden hier", proef = async (body: object) => (await doe("POST", "/api/blad/proef", body)).json;
  assert.equal((await doe("POST", "/api/blad/proef", { blad: bladCode(c) })).status, 401, "alleen met een open kluis");
  assert.equal((await doe("POST", "/api/setup/recover", { blad: bladCode(c), passphrase: zin })).status, 200);
  await proef({ blad: bladCode(c) }); await new Promise((r) => setTimeout(r, 300)); // de eerste keer onthoudt je kluis dat je het blad hebt
  const voor = lees(a, KLUIS), goed = await proef({ blad: bladCode(c) });
  assert.deepEqual([goed.stand, goed.code, goed.n, goed.cloud], ["goed", "ok", { open: 1, plekken: 1 }, "blad.test"]);
  assert.ok(!JSON.stringify(goed).includes(c.console.herstel!.sleutel), "de sleutel komt niet terug");
  const typ = c.console.herstel!.sleutel.match(/.{8}/g)!.join(" ").toUpperCase();
  assert.equal((await proef({ sleutel: typ })).code, "ok");
  assert.match((await doe("POST", "/api/blad/proef", { sleutel: "1234" })).json.error, /geen herstelsleutel/);
  assert.match((await doe("POST", "/api/blad/proef", { blad: "https://voorbeeld.nl" })).json.error, /geen code van een herstelblad/);
  assert.equal((await proef({ sleutel: "c".repeat(64) })).code, "ander");
  assert.equal((await proef({ blad: bladCode(nieuweKluis()) })).stand, "mis", "het blad van een andere cloud");
  assert.ok(lees(a, KLUIS).equals(voor), "de kopie in de opslag is nog dezelfde");
  // Er kwam een tweede opslag bij: het oude blad opent er maar één. En is de opslag weg, dan zegt de proef dat.
  const met = { ...c, stores: [a, s3("weg", "bestaatniet.invalid")] };
  assert.deepEqual(await proefBlad(met, c.console.herstel!.sleutel, [a]).then((r) => [r.stand, r.code, r.n]), ["let", "deels", { open: 1, plekken: 2 }]);
  assert.equal((await proefBlad({ ...c, stores: [b] }, c.console.herstel!.sleutel, [b])).code, "opslag");
  assert.equal((await doe("POST", "/api/vault/forget", { confirm: true })).status, 200);
  await app.close();
});

test("een nieuw blad bij een kluis van vroeger: pas na de controle geldt het, en dan opent het oude de kluis niet meer", async () => {
  const bestand = KLUISBESTAND, v = new Vault(bestand), oud = vroeger(), hoofd = oud.masterKey!, plek = map("nieuwblad");
  oud.stores = [plek]; oud.console.done = true; v.create("", oud, true); v.lock();
  const { app, doe } = await beheer();
  assert.equal((await doe("POST", "/api/unlock", { passphrase: hoofd })).status, 200);
  assert.equal((await doe("GET", "/api/config")).json.blad, "vroeger");
  assert.equal((await doe("POST", "/api/blad/klaar", { value: "x" })).status, 404);
  const n = (await doe("POST", "/api/blad/nieuw")).json, nieuw = n.groups.join("");
  assert.notEqual(nieuw, hoofd); assert.deepEqual((await doe("POST", "/api/blad/nieuw")).json, n, "nog een keer: hetzelfde blad");
  assert.ok((await doe("GET", "/api/blad/nieuw")).json.html.includes(n.groups[0]));
  // Halverwege gestopt: alles is nog zoals het was.
  assert.equal((await doe("GET", "/api/key")).json.groups.join(""), hoofd);
  new Vault(bestand).unlock(hoofd); assert.throws(() => new Vault(bestand).unlock(nieuw), /niet je herstelsleutel/);
  assert.match((await doe("POST", "/api/blad/klaar", { value: "00000000" })).json.error, new RegExp(`groep ${n.ask}`));
  assert.equal((await doe("POST", "/api/blad/klaar", { value: ` ${n.groups[n.ask - 1].toUpperCase()} ` })).status, 200);
  const na = (await doe("GET", "/api/config")).json; assert.deepEqual([na.blad, na.keyCheck], [null, "ok"]);
  assert.throws(() => new Vault(bestand).unlock(hoofd), /niet je herstelsleutel/);
  const w = new Vault(bestand); w.unlock(nieuw); assert.deepEqual([w.config!.masterKey, w.config!.console.herstelNieuw], [hoofd, undefined], "dezelfde cloud, dezelfde back-ups");
  for (let i = 0; i < 100 && !fs.existsSync(path.join(plek.dir!, KLUIS)); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await zoekMetBlad(nieuw, plek)).config.masterKey, hoofd, "en de hele kluis staat met de nieuwe sleutel op slot in de opslag");
  await app.close();
});

test("opnieuw beginnen na een kluis met een blad: de nieuwe kluis gaat open met je eigen wachtwoordzin, ook na een herstart", () => {
  const bestand = path.join(base, "opnieuw.json"), v = new Vault(bestand), ZIN = "vier losse woorden hier", open = (zin: string) => { const w = new Vault(bestand); w.unlock(zin); return w.config!; };
  v.create("", nieuweKluis(), true); v.destroy(); v.create(ZIN, nieuweKluis());
  assert.equal(open(ZIN).domain, "blad.test"); assert.throws(() => open(""), /Wachtwoordzin klopt niet/);
  // Ook als het bestand buiten de console om verdween, zonder eerst op slot te gaan.
  v.destroy(); v.create("", nieuweKluis(), true); fs.rmSync(bestand); v.create(ZIN, nieuweKluis()); v.config!.budget = 5; v.save(); assert.equal(open(ZIN).budget, 5);
});
