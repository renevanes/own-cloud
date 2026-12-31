/** Het bestand voor een kastje wordt vanzelf uitgegeven (.github/workflows/kastje.yml, kastje/uitgeven.sh). Gaat er iets mis, dan blijft staan wat er stond. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PI = "Eigen-Cloud-kastje-raspberry-pi.img.xz", PC = "Eigen-Cloud-kastje-computer.img.xz", ALLE = [PC, PI, "SHA256SUMS", "kastje.json"].sort();
const map = fs.mkdtempSync(path.join(os.tmpdir(), "kastje-uitgeven-")), bin = path.join(map, "bin");
test.after(() => fs.rmSync(map, { recursive: true, force: true }));

/** Een nagemaakte gh met één uitgave. `stuk` zegt welke wijzigingen mislukken: vanaf de hoeveelste, en hoeveel achter elkaar. */
fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, "docker"), "#!/bin/sh\n", { mode: 0o755 });
fs.writeFileSync(path.join(bin, "gh"), `#!${process.execPath}
const fs = require("fs"), crypto = require("crypto"), a = process.argv.slice(2), s = JSON.parse(fs.readFileSync(process.env.STAND, "utf8"));
const klaar = (code = 0, zin = "") => { fs.writeFileSync(process.env.STAND, JSON.stringify(s)); if (zin) console.error(zin); process.exit(code); };
const wijzig = () => { s.teller++; if (s.teller >= s.vanaf && s.teller < s.vanaf + s.keer) klaar(1, "HTTP 502"); };
if (a[0] === "release") {
  if (a[1] === "view") klaar(s.er ? 0 : 1);
  if (a[1] === "create") { s.er = true; klaar(); }
  if (a[1] === "edit") klaar();
  if (a[1] === "upload") for (const f of a.slice(3)) { wijzig(); if (s.lijst.some((x) => x.name === f)) klaar(1, "bestaat al"); s.lijst.push({ name: f, id: ++s.id, inhoud: fs.readFileSync(f, "utf8") }); }
  klaar();
}
const m = a.indexOf("-X"), id = Number(/assets\\/(\\d+)/.exec(a.join(" "))?.[1]), x = s.lijst.find((y) => y.id === id);
if (m < 0 && id) { process.stdout.write(x.inhoud); klaar(); }
if (m < 0) { for (const y of s.lijst) console.log(y.name, y.id, "sha256:" + (s.kapot && y.name.includes("computer") ? "0" : crypto.createHash("sha256").update(y.inhoud).digest("hex"))); klaar(); }
wijzig(); if (!x) klaar(1, "HTTP 404");
if (a[m + 1] === "DELETE") { s.lijst = s.lijst.filter((y) => y !== x); klaar(); }
const naam = a.find((y) => y.startsWith("name=")).slice(5); if (s.lijst.some((y) => y !== x && y.name === naam)) klaar(1, "HTTP 422");
x.name = naam; klaar();
`, { mode: 0o755 });

type Stand = { er: boolean; id: number; teller: number; vanaf: number; keer: number; kapot?: boolean; lijst: { name: string; id: number; inhoud: string }[] };
/** Een eigen nagemaakt GitHub per proef, zodat ze naast elkaar kunnen. */
function github(lijst: Stand["lijst"] = []) {
  const dir = fs.mkdtempSync(path.join(map, "github-")), STAND = path.join(dir, "stand.json"), stand = () => JSON.parse(fs.readFileSync(STAND, "utf8")) as Stand;
  const zet = (o: Partial<Stand>) => fs.writeFileSync(STAND, JSON.stringify({ ...(fs.existsSync(STAND) ? stand() : { er: lijst.length > 0, id: Math.max(0, ...lijst.map((x) => x.id)), lijst }), teller: 0, vanaf: 1e9, keer: 0, kapot: false, ...o }));
  const geef = (v: string) => new Promise<{ status: number | null; stderr: string }>((klaar) => {
    const uit = fs.mkdtempSync(path.join(dir, "uit-"));
    for (const s of ["raspberry-pi", "computer"]) { fs.writeFileSync(path.join(uit, `Eigen-Cloud-kastje-${v}-${s}.img.xz`), `${s} ${v}`); fs.writeFileSync(path.join(uit, `Eigen-Cloud-kastje-${v}-${s}.img.uitgepakt.sha256`), `${"a".repeat(64)}  x\n`); }
    const p = spawn("bash", ["kastje/uitgeven.sh", v, uit], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, STAND, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "wie/wat", GITHUB_SHA: "a".repeat(40), NOGEENS_WACHT: "0" } });
    let stderr = ""; p.stderr.on("data", (d) => { stderr += d; }); p.on("close", (status) => klaar({ status, stderr }));
  });
  /** Welke versie er staat, als alle vier de bestanden bij elkaar horen; anders wat eraan mankeert. */
  const staat = () => {
    const l = Object.fromEntries(stand().lijst.map((x) => [x.name, x.inhoud])), j = JSON.parse(l["kastje.json"] ?? "null"), v = j?.versie;
    const sha = (t = "") => crypto.createHash("sha256").update(t).digest("hex");
    return l[PI] === `raspberry-pi ${v}` && l[PC] === `computer ${v}` && j["raspberry-pi"].sha256 === sha(l[PI]) && l.SHA256SUMS === `${sha(l[PI])}  ${PI}\n${sha(l[PC])}  ${PC}\n` ? v : `door elkaar: ${JSON.stringify(l)}`;
  };
  zet({}); return { stand, zet, geef, staat, namen: () => stand().lijst.map((x) => x.name).sort() };
}

test("een nieuwe versie vervangt de vorige, een oudere nooit", async () => {
  const g = github();
  for (const [v, daarna] of [["1.9", "1.9"], ["1.10", "1.10"], ["1.9", "1.10"], ["1.10", "1.10"]]) { const r = await g.geef(v); assert.equal(r.status, 0, r.stderr); assert.equal(g.staat(), daarna); assert.deepEqual(g.namen(), ALLE); }
});

test("komt een bestand anders aan dan het vertrok, dan blijft het vorige staan", async () => {
  const g = github(); await g.geef("1.1"); g.zet({ kapot: true }); assert.notEqual((await g.geef("1.2")).status, 0); assert.equal(g.staat(), "1.1"); assert.deepEqual(g.namen(), ALLE);
});

test("hapert GitHub, op welk moment ook, dan staat er één hele versie; de volgende keer komt het goed", async () => {
  const g = github(); await g.geef("1.1"); const begin = g.stand().lijst; g.zet({}); await g.geef("1.2"); const stappen = g.stand().teller; assert.ok(stappen >= 15, String(stappen));
  const gevallen = Array.from({ length: stappen }, (_, i) => [4, 1e6].map((keer) => [i + 1, keer])).flat();
  const doe = async () => {
    for (let geval = gevallen.shift(); geval; geval = gevallen.shift()) {
      const [n, keer] = geval, g = github(begin); g.zet({ vanaf: n, keer }); const r = await g.geef("1.2"), waar = `stap ${n}, ${keer} keer: ${r.stderr}`;
      if (r.status === 0) assert.equal(g.staat(), "1.2", waar); else if (keer < 1e6) assert.equal(g.staat(), "1.1", waar);
      if (keer < 1e6) continue;
      // Blijft GitHub weg, dan kan ook terugzetten niet. Zodra het er weer is, maakt de volgende uitgave het af.
      g.zet({}); const s = await g.geef("1.3"); assert.equal(s.status, 0, `${waar}\n${s.stderr}`); assert.equal(g.staat(), "1.3", waar); assert.deepEqual(g.namen(), ALLE, waar);
    }
  };
  await Promise.all([doe(), doe(), doe(), doe()]);
});

test("main geeft vanzelf uit als er iets verandert dat in het bestand zit, pas na alle proeven en één tegelijk", () => {
  const wf = fs.readFileSync(".github/workflows/kastje.yml", "utf8"), push = /^ {2}push:\n {4}branches: \[main\]\n {4}paths: \[(.+)\]$/m.exec(wf); assert.ok(push);
  const paden = push[1].split(", ").map((p) => p.replaceAll('"', "")); for (const p of paden) assert.ok(fs.existsSync(p.replace("/**", "")), p);
  // Wat bouw.sh uit deze repository pakt, staat bij de paden.
  const bouw = fs.readFileSync("kastje/bouw.sh", "utf8"), gebruikt = [...[...bouw.matchAll(/"\$HIER\/([\w./-]+)"/g)].map((m) => `kastje/${m[1]}`), ...[...bouw.matchAll(/from "\.\/(src\/[\w./-]+)"/g)].map((m) => m[1])]; assert.ok(gebruikt.length >= 3);
  for (const g of gebruikt) assert.ok(paden.some((p) => (p.endsWith("/**") ? `${g}/`.startsWith(p.slice(0, -2)) : p === g)), `${g} zit in het bestand, maar staat niet bij push in kastje.yml`);
  assert.ok(paden.includes("kastje/bouw.sh") && paden.includes(".github/workflows/kastje.yml")); assert.match(wf, /^ {2}workflow_dispatch: \{\}$/m);
  assert.match(wf, /^concurrency:\n {2}group: kastje-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m);
  assert.match(wf, /^ {2}uitgeven:\n {4}needs: bestand\n {4}if: github\.ref == 'refs\/heads\/main'$/m); assert.doesNotMatch(wf, /continue-on-error/);
});
