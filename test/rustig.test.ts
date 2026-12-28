/** Rustige updates: een cloud bij een aanbieder neemt een versie pas als die een week goed draait; andere clouds meteen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { checkForUpdates, latestKnown, updateSummary } from "../src/cluster/updates.js";
import { rustigeImages } from "../src/cluster/rustig.js";
import type { ClusterService } from "../src/cluster/service.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustig-"));
const NU = "2026-12-24T12:00:00Z";
const uit = (v: string, dag: string, meer = {}) => ({ tag_name: `v${v}`, published_at: `2026-12-${dag}T10:00:00Z`, draft: false, prerelease: false, ...meer });
const UITGAVEN = [uit("1.103", "24"), uit("1.102", "19"), uit("1.101", "17"), uit("1.100", "16"), uit("1.99", "10")];

function kies(regels: object, proef: string, huidig: string, uitgaven: object[] = UITGAVEN) {
  fs.writeFileSync(path.join(dir, "u.json"), JSON.stringify(uitgaven));
  fs.writeFileSync(path.join(dir, "r.json"), JSON.stringify(regels));
  const r = spawnSync("python3", ["scripts/rustig.py", path.join(dir, "u.json"), path.join(dir, "r.json"), proef, huidig, NU], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : `fout ${r.status}`;
}

test("rustig wordt de nieuwste versie die een week uit is, en gaat nooit terug", () => {
  assert.equal(kies({}, "1.103", "1.99"), "1.101", "precies een week telt; 1.102 is er pas vijf dagen");
  assert.equal(kies({}, "1.103", ""), "1.101");
  assert.equal(kies({}, "1.103", "1.101"), "", "blijft staan");
  assert.equal(kies({}, "1.103", "1.102"), "", "niet terug");
  assert.equal(kies({}, "1.100", "1.99"), "1.100", "nooit nieuwer dan wat de proefcloud draait");
  assert.equal(kies({}, "", "1.99"), "", "de proefcloud antwoordt niet: niets doen");
  assert.equal(kies({}, "1.103", "1.99", [uit("1.101", "10", { prerelease: true }), uit("1.100", "10", { draft: true })]), "");
});

test("tegenhouden en meteen in rustig.json", () => {
  assert.equal(kies({ tegenhouden: [{ van: "1.101", tot: "1.102" }] }, "1.103", "1.99"), "1.100");
  assert.equal(kies({ tegenhouden: [{ van: "1.90", tot: "1.102" }], meteen: "1.103" }, "1.103", "1.99"), "1.103", "de herstelversie wacht geen week");
  assert.equal(kies({ meteen: "1.103" }, "", "1.99"), "1.103");
  assert.equal(kies({ meteen: "1.104" }, "1.103", "1.99"), "1.101", "nog niet uit");
  assert.equal(kies({ tegenhouden: [{ van: "1.103", tot: "1.103" }], meteen: "1.103" }, "1.103", "1.101"), "");
  assert.match(kies({ tegenhouden: [{ van: "x", tot: "1.2" }] }, "1.103", "1.99"), /^fout/);
  const echt = JSON.parse(fs.readFileSync("rustig.json", "utf8"));
  assert.doesNotMatch(kies(echt, "1.103", "1.99"), /^fout/, "het echte bestand is leesbaar");
});

function nepCloud(ref: string) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT)");
  const getSetting = (k: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(k) as { value: string } | undefined)?.value;
  const zet = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(k, v);
  const nodes = [{ id: "n-ander", kind: "data", status: "ready" }];
  zet("node_info", JSON.stringify({ "n-ander": { version: "1.100", updater: true } }));
  zet("update_mode", "melden");
  const svc = { cfg: { image: { ref, caddyRef: ref.replace("eigen-cloud", "eigen-caddy") } }, db, getSetting, setSettingRaw: zet, self: { id: "n-ik" }, nodes: () => nodes, policy: () => ({ minDataNodes: 1 }), event: () => {} } as unknown as ClusterService;
  return { svc, zet, getSetting };
}
const KLANT = JSON.stringify({ url: "https://dienst.test", orderId: "o1", token: "t" });

test("een klantcloud volgt de rustige lijn, een eigen cloud de nieuwste versie", async (t) => {
  const f = path.join(dir, "release.json");
  process.env.EIGEN_RELEASE_URL = `file://${f}`;
  t.after(() => { delete process.env.EIGEN_RELEASE_URL; });
  const img = (v: string) => ({ version: v, image: `ghcr.io/x/eigen-cloud@sha256:${"a".repeat(64)}` });
  fs.writeFileSync(f, JSON.stringify(img("1.103")));
  const { svc, zet, getSetting } = nepCloud("ghcr.io/x/eigen-cloud:latest");

  assert.equal((await checkForUpdates(svc))?.version, "1.103");
  assert.equal(updateSummary(svc).available, "1.103");
  assert.equal(updateSummary(svc).rustig, false);

  zet("dienst_report", KLANT);
  assert.equal(latestKnown(svc), null, "wat hij als eigen cloud vond, telt meteen niet meer");
  assert.equal(updateSummary(svc).available, null);
  assert.equal(await checkForUpdates(svc), null, "nog geen rustige versie: wachten");
  assert.equal(getSetting("release_error") || "", "", "en dat is geen fout");

  fs.writeFileSync(f, JSON.stringify({ ...img("1.103"), rustig: img("1.101") }));
  assert.equal((await checkForUpdates(svc))?.version, "1.101");
  assert.equal(updateSummary(svc).available, "1.101");

  const komt = updateSummary(svc).komt, nu = Date.now();
  zet("update_mode", "auto");
  const om = updateSummary(svc).komt!.om; assert.equal(komt, null, "op melden komt er niets vanzelf"); assert.ok(om >= nu && om < nu + 864e5, "ergens in de eerste dag");
  assert.equal(updateSummary(svc).komt!.om, om, "en dat moment schuift niet mee");
  zet("update_window", "0-24"); zet("update_plan", JSON.stringify({ keer: nu + 5000 })); assert.equal(updateSummary(svc).komt!.om, nu + 5000, "een eigen moment gaat voor");
  zet("update_plan", ""); fs.writeFileSync(f, JSON.stringify({ ...img("1.103"), rustig: { ...img("1.102"), dringend: "1.100" } })); zet("update_mode", "melden"); await checkForUpdates(svc); zet("update_mode", "auto");
  assert.ok(updateSummary(svc).komt!.om - Date.now() < 1000, "een ernstige fout wacht niet"); zet("update_mode", "melden");

  zet("dienst_report", "");
  assert.equal((await checkForUpdates(svc))?.version, "1.103", "weer zelf beheerd: de nieuwste");
});

test("eerste server van een nieuwe klant: de rustige versie; een bestaande of eigen cloud: zoals altijd", () => {
  const image = { ref: "ghcr.io/x/eigen-cloud:latest", caddyRef: "ghcr.io/x/eigen-caddy:latest" };
  assert.deepEqual(rustigeImages(image, { dienst_report: KLANT }), { appImage: "ghcr.io/x/eigen-cloud:rustig", caddyImage: "ghcr.io/x/eigen-caddy:rustig" });
  assert.deepEqual(rustigeImages({ ref: `ghcr.io/x/eigen-cloud@sha256:${"b".repeat(64)}`, caddyRef: image.caddyRef }, { dienst_report: KLANT }).appImage, "ghcr.io/x/eigen-cloud:rustig");
  assert.deepEqual(rustigeImages(image, { mail_from: "a@b.nl" }), {});
  assert.deepEqual(rustigeImages(image, undefined), {}, "wakker maken en terugzetten: nooit een oudere versie over nieuwere gegevens");
  assert.deepEqual(rustigeImages({ ref: "eigen-cloud:latest" }, { dienst_report: KLANT }), {});
});
