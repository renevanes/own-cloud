/**
 * Een draaiende cloud in Beheer zetten met een code uit de cloud, en daarna gelijk blijven: wat je in de cloud verandert komt in de kluis, en andersom,
 * zonder dat een kluis die een tijd dicht was iets terugdraait. Met een echte server en nagebootste opslag op schijf.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adminProof, recoverAdminConfig } from "../src/cluster/admin.js";
import { maakBasis, standVan, voegSamen, type Beheer } from "../src/cluster/beheerstand.js";
import { DEFAULT_POLICY, keysFor } from "../src/cluster/config.js";
import { openJson } from "../src/cluster/crypto.js";
import { rpc } from "../src/cluster/transport.js";
import { bladCode, bladOud } from "../src/console/herstelsleutel.js";
import type { AdminConfig } from "../src/console/vault.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "naarapp-")), ZIN = "vier losse woorden hier", PW = "mijn-cloud-wachtwoord-1";
process.env.EIGEN_CONSOLE_LOCAL = "1"; process.env.EIGEN_VAULT = path.join(base, "kluis.json");
const { buildConsole } = await import("../src/console/server.js"), { bijgewerkt } = await import("../src/console/herstelkopie.js"), { Vault } = await import("../src/console/vault.js");

let h: Harness, url: string, token: string;
before(async () => {
  h = await startFirstNode(base, { minDataNodes: 1, witnesses: 0, autoHeal: false });
  url = `http://127.0.0.1:${h.first.http}`;
  await waitFor("de cloud draait", async () => (await api(url, "/healthz")).status === 200);
  await zetWachtwoord(h, PW);
  token = await waitFor("inloggen", async () => (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token);
});
after(() => { killAll(h); fs.rmSync(base, { recursive: true, force: true }); });

function beheer() {
  let cookie = "";
  const app = buildConsole();
  return async (method: "GET" | "POST" | "PUT", pad: string, payload?: object) => {
    const r = await (await app).inject({ method, url: pad, payload, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })() };
  };
}
/** Wat er nu echt in de kluis op schijf staat. */
const kluis = () => { const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); return v.config!; };
const code = async (wachtwoord = PW) => api(url, "/api/security/naar-app", { method: "POST", token, body: { password: wachtwoord } });
const kopie = async (c: AdminConfig, i = 0) => recoverAdminConfig(c.masterKey!, c.stores[i]).catch(() => null) as Promise<AdminConfig | null>;
/** Zoals een wijziging in de app van de cloud: de kluis weet er nog niets van. */
const inDeCloud = (c: AdminConfig, providers: Record<string, Record<string, string>>) => {
  const update = { stores: c.stores, providers, dns: c.dns };
  return rpc<{ ok: boolean }>(keysFor(c).cluster, h.cfg.advertise.clusterUrl, { type: "adminConfig", update, proof: adminProof(c.masterKey!, update) }, 5000);
};

/** Wat de cloud zelf nu gebruikt. */
const stand = async (c: AdminConfig): Promise<Beheer> => {
  const vraag = { at: Date.now() }, r = await rpc<{ inhoud: string }>(keysFor(c).cluster, h.cfg.advertise.clusterUrl, { type: "beheerStand", vraag, proof: adminProof(c.masterKey!, vraag) }, 5000);
  return openJson<{ beheer: Beheer }>(keysFor(c).manifest!, Buffer.from(r.inhoud, "base64"), "beheerstand").beheer;
};

test("samenvoegen: per onderdeel telt wie het veranderde", () => {
  const b = (providers: Beheer["providers"], uren = 24): Beheer => ({ stores: [], providers, dns: [], policy: { ...DEFAULT_POLICY, snapshotEveryHours: uren } });
  const was = b({ a: { t: "1" }, b: { t: "1" }, c: { t: "1" } }), d = maakBasis(was, {}, 1).delen;
  const kluis = b({ a: { t: "2" }, b: { t: "1" }, d: { t: "nieuw" } }), cloud = b({ a: { t: "3" }, b: { t: "4" }, c: { t: "1" }, e: { t: "nieuw" } }, 12);
  assert.deepEqual(voegSamen(d, kluis, cloud), b({ a: { t: "2" }, b: { t: "4" }, d: { t: "nieuw" }, e: { t: "nieuw" } }, 12), "c is in de kluis weggehaald, b in de cloud veranderd");
  assert.deepEqual(voegSamen(null, kluis, cloud), cloud, "zonder vorige keer telt de cloud");
  assert.equal(standVan(b({ a: { x: "1", y: "2" } })), standVan(b({ a: { y: "2", x: "1" } })), "de volgorde telt niet");
});

test("een code maken kan alleen met je wachtwoord, en hij werkt één keer", async () => {
  assert.equal((await code("fout-wachtwoord")).status, 400);
  assert.equal((await api(url, "/api/security/naar-app", { method: "POST", body: { password: PW } })).status, 401);
  assert.deepEqual((await api(url, "/api/cluster/naar-app", { token })).json, { kan: true, cluster: true });
  const wissel = (c: string) => api(url, "/api/login/beheer", { method: "POST", body: { code: c } });
  const eerste = (await code()).json.code;
  assert.match(eerste, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const r = await wissel(eerste.toLowerCase());
  assert.equal(r.status, 200, r.text); assert.equal(r.json.config.masterKey, h.cfg.masterKey);
  assert.equal((await wissel(eerste)).status, 400, "een tweede keer niet");
  const tweede = (await code()).json.code;
  for (let i = 0; i < 5; i++) assert.equal((await wissel("AAAAA-AAAAA")).status, 400);
  assert.equal((await wissel(tweede)).status, 400, "na vijf verkeerde pogingen is ook de goede weg");
});

test("de cloud staat daarna in Beheer, en blijft gelijk in allebei de richtingen", async () => {
  // De cloud houdt zelf een kopie van zijn instellingen bij, ook al was er nooit een kluis.
  const start = { ...h.cfg, console: {} } as AdminConfig;
  await waitFor("kopie in elke opslag", async () => !!(await kopie(start)) && !!(await kopie(start, 1)));

  const doe = beheer();
  assert.match((await doe("POST", "/api/setup/ophalen", { adres: "http://cloud.voorbeeld.nl", code: "ABCDE-FGHJK", passphrase: ZIN })).json.error, /niet beveiligd/);
  assert.match((await doe("POST", "/api/setup/ophalen", { adres: url, code: "ABCDE-FGHJK", passphrase: ZIN })).json.error, /klopt niet of is verlopen/);
  const r = await doe("POST", "/api/setup/ophalen", { adres: url, code: (await code()).json.code, passphrase: ZIN });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const c = kluis();
  assert.equal(c.masterKey, h.cfg.masterKey); assert.deepEqual(c.stores, h.cfg.stores); assert.deepEqual(c.providers, h.cfg.providers);
  assert.ok(c.console.done && !c.console.keyConfirmed && c.console.herstel!.sleutel !== c.masterKey); assert.equal(bladOud(c), "geen");
  assert.equal((await doe("GET", "/api/status")).json.state, "awake");

  // In de cloud komt er een aanbieder bij. Een oude kluis die daarna iets doorgeeft, haalt hem niet weg.
  assert.ok((await inDeCloud(c, { ...c.providers, hetzner: { token: "uit-de-cloud", uitApp: "1" } })).ok);
  assert.equal((await doe("POST", "/api/costs/budget", { budget: "25" })).status, 200);
  await bijgewerkt(); assert.equal(kluis().providers.hetzner?.token, "uit-de-cloud", "de kluis heeft de nieuwe aanbieder");
  const live = async () => (await kopie(c))!;
  await waitFor("de cloud heeft het budget", async () => (await live()).console.budget === 25 && (await live()).providers.hetzner);

  // En andersom: wat je in Beheer kiest, komt in de cloud, zonder wat daar stond te veranderen.
  assert.equal((await doe("PUT", "/api/policy", { autoReplaceAfterMin: 42 })).status, 200);
  await waitFor("de cloud volgt", async () => (await api(url, "/api/cluster/status", { token })).json.policy?.autoReplaceAfterMin === 42);
  assert.ok((await live()).providers.hetzner);

  // Het herstelblad: controleren, en dan staat de kluis op slot in elke opslag.
  const k = (await doe("GET", "/api/key")).json;
  assert.equal((await doe("POST", "/api/key/confirm", { group: k.ask, value: k.groups[k.ask - 1] })).status, 200);
  await bijgewerkt(); assert.ok(c.stores.every((s) => fs.existsSync(path.join(s.dir!, "kluis.enc"))), "de kluis staat in de opslag");
});

test("een kluis van vroeger: de eerste wijziging in Beheer gaat gewoon door, en wat de cloud erbij kreeg blijft", async () => {
  const doe = beheer(), v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); const c = v.config!;
  delete c.console.gelijk; c.providers = { ...c.providers, exoscale: { apiKey: "a", apiSecret: "b", uitApp: "1" } }; v.save();
  assert.ok((await inDeCloud(c, { ...c.providers, upcloud: { token: "erbij-in-de-cloud", uitApp: "1" } })).ok);
  assert.equal((await doe("POST", "/api/unlock", { passphrase: ZIN })).status, 200);
  assert.equal((await doe("DELETE", "/api/providers/exoscale")).status, 200); await bijgewerkt();
  for (const [waar, p] of [["de kluis", kluis().providers], ["de cloud", (await stand(c)).providers]]) assert.deepEqual([p.exoscale, p.upcloud?.token, p.hetzner?.token], [undefined, "erbij-in-de-cloud", "uit-de-cloud"], waar);
});

test("nog een toestel: er is al een herstelblad, en een oud toestel zet er niets overheen", async () => {
  const eerste = kluis(); await waitFor("de kopie noemt het blad", async () => (await kopie(eerste))?.console.kluisVan);
  await bijgewerkt();
  const kluisIn = () => fs.readFileSync(path.join(eerste.stores[0].dir!, "kluis.enc")), voor = kluisIn();
  // Het tweede toestel: dezelfde console met een andere kluis.
  const file = process.env.EIGEN_VAULT!, bewaard = fs.readFileSync(file), doe = beheer();
  assert.equal((await doe("POST", "/api/vault/forget", { confirm: true })).status, 200);
  const met = { adres: url, code: (await code()).json.code, passphrase: ZIN };
  const vraagt = await doe("POST", "/api/setup/ophalen", met);
  assert.equal(vraagt.status, 400); assert.equal(typeof vraagt.json.blad, "number");
  assert.equal((await doe("POST", "/api/setup/ophalen", { ...met, toch: true })).status, 200, "dezelfde code: hij is al ingewisseld");
  assert.equal((await doe("POST", "/api/costs/budget", { budget: "30" })).status, 200);
  await bijgewerkt(); assert.ok(kluis().console.bladElders);
  assert.deepEqual(kluisIn(), voor, "zolang het nieuwe blad niet is bevestigd blijft het oude gelden");
  const k = (await doe("GET", "/api/key")).json;
  assert.equal((await doe("POST", "/api/key/confirm", { group: k.ask, value: k.groups[k.ask - 1] })).status, 200);
  await bijgewerkt(); assert.ok(!kluisIn().equals(voor) && !kluis().console.bladElders, "nu geldt het nieuwe blad");
  const tweede = kluisIn();
  // En het eerste toestel weer: het beheert de cloud, maar laat de kluis in de opslag met rust.
  await doe("POST", "/api/vault/forget", { confirm: true }); fs.writeFileSync(file, bewaard);
  assert.equal((await doe("POST", "/api/unlock", { passphrase: ZIN })).status, 200);
  assert.equal((await doe("POST", "/api/costs/budget", { budget: "35" })).status, 200);
  await bijgewerkt(); assert.ok(kluis().console.bladElders, "het merkt dat er een nieuwer blad is");
  assert.deepEqual(kluisIn(), tweede); assert.equal((await doe("GET", "/api/config")).json.blad, "elders");
});

test("de cloud is weg: met het blad komt ook terug wat je het laatst in de cloud veranderde", async () => {
  // Een nieuw blad op dit toestel, zodat dit weer het geldende is.
  const doe = beheer(); assert.equal((await doe("POST", "/api/unlock", { passphrase: ZIN })).status, 200);
  const n = (await doe("POST", "/api/blad/nieuw")).json;
  assert.equal((await doe("POST", "/api/blad/klaar", { value: n.groups[n.ask - 1] })).status, 200);
  await bijgewerkt(); assert.ok(!kluis().console.bladElders, "het nieuwe blad geldt");
  const c = kluis(), blad = bladCode(c), kluisIn = fs.readFileSync(path.join(c.stores[0].dir!, "kluis.enc"));
  assert.ok((await inDeCloud(c, { ...c.providers, scaleway: { secretKey: "daarna-gekoppeld", uitApp: "1" } })).ok);
  await waitFor("de cloud schrijft zijn kopie", async () => (await kopie(c))?.providers.scaleway && (await kopie(c, 1))?.providers.scaleway);
  killAll(h);
  assert.deepEqual(fs.readFileSync(path.join(c.stores[0].dir!, "kluis.enc")), kluisIn, "de kluis zelf weet er nog niets van");
  assert.equal((await doe("POST", "/api/vault/forget", { confirm: true })).status, 200);
  const r = await doe("POST", "/api/setup/recover", { blad, passphrase: ZIN });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([kluis().providers.scaleway?.secretKey, kluis().providers.hetzner?.token], ["daarna-gekoppeld", "uit-de-cloud"]);
});
