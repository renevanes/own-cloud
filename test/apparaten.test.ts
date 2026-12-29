/** Je telefoon en je NAS in de overzichten van je servers (src/zekerheid/apparaten.ts): wat erop draait, en dat ze geen server zijn. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-apparaten-"));
process.env.DATA_DIR = path.join(tmp, "data");
const PW = "een-heel-lang-wachtwoord", APP = "Eigen Cloud-app op Google Pixel 9";
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { eigenApparaten } = await import("../src/zekerheid/apparaten.js");
const { alles, logVan } = await import("../src/cluster/onderdelen/bewaard.js");
const { net, werkBij } = await import("../src/cluster/onderdelen/ronde.js");

const DAG = 864e5, NU = Date.now(), KOPIE = "ab".repeat(16);
/** Alleen wat de overzichten van een cloud vragen: één server en een opslag. */
const raft = { stemtTelefoon: null as string | null, er: new Set<string>(), isLeader: () => true, telefoonsEr: () => raft.er, status: () => ({ leaderId: "n1" }) };
const svc = { db, raft, opslagMaten: [], getSetting, setSettingRaw: setSetting, nodes: () => [], self: { id: "n1" }, cfg: { cluster: "thuis", providers: {}, dns: [], stores: [] } } as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, "user-agent": APP } }); assert.ok(r.statusCode < 300, `${url}: ${r.statusCode} ${r.body}`); return r.json(); };
/** De telefoon zoals de cloud hem kent: het toestel van deze sessie. */
const toestel = () => db.prepare("SELECT toestel FROM toestel_sessies").pluck().get() as string;
const stemt = (o: object = {}) => setSetting("telefoon_scheids", JSON.stringify([{ id: "tel-1", naam: "Google Pixel 9", hash: "x", sinds: NU - DAG, toestel: toestel(), ...o }]));
const kopie = (o: object = {}) => setSetting("telefoonkopie", JSON.stringify([{ id: KOPIE, naam: "Google Pixel 9", sinds: NU - DAG, gezien: NU - 1000, heel: NU - DAG, bytes: 3.2e9, delen: ["bijlagen", "bestanden"], toestel: toestel(), ...o }]));

before(async () => {
  app = await buildApp(); setPassword(PW); net.certificaat = async () => null;
  const r = await app.inject({ method: "POST", url: "/api/login", headers: { "user-agent": APP, "x-toestel": "" }, payload: { user: "", password: PW } }); token = r.json().token;
  setClusterService(svc); await vraag("GET", "/api/toestellen");
});
beforeEach(() => { raft.stemtTelefoon = null; raft.er = new Set(); for (const k of ["telefoon_scheids", "telefoon_bereik", "telefoonkopie", "thuiskopie"]) setSetting(k, ""); db.exec("DELETE FROM onderdelen; DELETE FROM onderdeel_log"); });
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("doet niets iets voor je cloud, dan staat er ook niets", () => assert.deepEqual(eigenApparaten(svc), []));

test("een telefoon die meebeslist en een kopie bewaart staat er één keer, met de naam die je hem gaf", async () => {
  stemt(); kopie(); raft.er.add("tel-1"); raft.stemtTelefoon = "tel-1";
  await vraag("PATCH", `/api/toestellen/${toestel()}`, { naam: "Mijn telefoon" });
  const l = eigenApparaten(svc, NU); assert.equal(l.length, 1);
  assert.partialDeepStrictEqual(l[0], { id: toestel(), soort: "telefoon", naam: "Mijn telefoon", beslist: { nu: true, er: true, procent: null }, kopie: { heel: NU - DAG, vers: true, bytes: 3.2e9, deels: true, mis: null } });
  assert.ok(l[0].laatst! >= NU - 1000);
  await vraag("PATCH", `/api/toestellen/${toestel()}`, { naam: "" });
  // Weten we niet welk toestel het is, dan staan ze los van elkaar.
  stemt({ toestel: undefined }); assert.deepEqual(eigenApparaten(svc, NU).map((a) => [a.id, !!a.beslist, !!a.kopie]), [["tel-1", true, false], [toestel(), false, true]]);
});

test("de NAS staat erbij, en zegt het als hij er niet meer bij kan", () => {
  setSetting("thuiskopie", JSON.stringify({ sinds: NU - 9 * DAG, gezien: NU, heel: NU - DAG, bytes: 5e9 }));
  assert.partialDeepStrictEqual(eigenApparaten(svc, NU), [{ id: "thuiskopie", soort: "nas", kopie: { vers: true, mis: "verlopen" }, beslist: null }]);
});

test("Servers, Eigen servers en Toestellen krijgen dezelfde lijst, en het is nooit een server", async () => {
  stemt(); kopie({ reden: "vol" });
  const helpt = (await vraag("GET", "/api/toestellen")).helpt; assert.equal(helpt.length, 1); assert.equal(helpt[0].id, toestel()); assert.equal(helpt[0].kopie.mis, "vol");
  assert.equal((await vraag("GET", "/api/toestellen")).toestellen.find((t: any) => t.id === toestel()).naam, helpt[0].naam);
});

test("Alle onderdelen: een eigen pagina met wat erop draait; hoe het er nu mee gaat staat er vers bij en vult het logboek niet", async () => {
  stemt(); kopie(); raft.er.add("tel-1"); werkBij(svc, NU);
  const rij = () => alles(svc, true).find((r) => r.soort === "apparaat")!; assert.deepEqual(rij().hier!.feiten.taken, ["beslist", "kopie"]); assert.equal(rij().hoort, "cloud"); assert.equal(rij().los, false);
  const l = (await vraag("GET", "/api/cluster/onderdelen")).lijst; assert.deepEqual(l.find((r: any) => r.soort === "apparaat").draait, ["beslist", "kopie"]);
  const een = await vraag("GET", `/api/cluster/onderdelen/${toestel()}`); assert.partialDeepStrictEqual(een, { soort: "apparaat", hier: { feiten: { taken: ["beslist", "kopie"], "kopie-tot": NU - DAG, bezet: 3.2 } }, kan: { naam: null, herstart: null, groter: false, weg: null } });
  // Hij gaat even uit en komt terug, en haalt een nieuwe kopie op: geen wijziging.
  raft.er.clear(); kopie({ heel: NU, bytes: 4e9 }); werkBij(svc, NU + 6 * 60_000); assert.equal(logVan(svc, rij().id, 1e15, 9).length, 0);
  assert.equal((await vraag("GET", `/api/cluster/onderdelen/${toestel()}`)).hier.feiten.bezet, 4);
  setSetting("telefoonkopie", ""); werkBij(svc, NU + 12 * 60_000); assert.partialDeepStrictEqual(logVan(svc, rij().id, 1e15, 9), [{ wat: "feit:taken", oud: "kopie", nieuw: null, door: "jij" }]);
  // Net gekoppeld: hij is meteen te openen, ook als de ronde nog moet komen.
  db.exec("DELETE FROM onderdelen"); assert.equal((await vraag("GET", `/api/cluster/onderdelen/${toestel()}`)).soort, "apparaat");
});

test("sluit je hem af, dan staat hij nergens meer", () => {
  stemt(); kopie(); assert.equal(eigenApparaten(svc).length, 1);
  db.prepare("UPDATE toestellen SET dicht_op = ? WHERE id = ?").run(NU, toestel()); assert.deepEqual(eigenApparaten(svc), []);
  db.prepare("UPDATE toestellen SET dicht_op = NULL").run();
});
