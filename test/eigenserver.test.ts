/** Eigen servers: wat ze moeten kunnen, het installatiescript op een nagebootste machine, en echt aansluiten als scheidsrechter en hoofdcloud. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { composeVan } from "../src/cluster/cloudinit.js";
import { eisen, uitval, wachtMs, zelfToegevoegd } from "../src/cluster/eigeneisen.js";
import { installScript, leesAdres, type ScriptOpts } from "../src/cluster/eigenserver.js";
import { api, freePort, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

test("de eisen: per rol, en de schijf groeit mee met je gegevens", () => {
  const [hoofd, reserve, getuige] = eisen(4e9, 7946);
  assert.deepEqual(hoofd.minstens, { cpus: 1, ram: 2, schijf: 25 }); assert.deepEqual({ ...reserve, rol: "" }, { ...hoofd, rol: "" }, "een reserve moet het kunnen overnemen");
  assert.deepEqual([getuige.minstens.ram, getuige.poorten], [1, [7946]]);
  assert.deepEqual(eisen(200e9, 7946).map((e) => [e.minstens.schijf, e.beter.schijf]), [[260, 610], [260, 610], [10, 20]]);
  assert.ok(zelfToegevoegd({ provider: "manual", region: "Thuis" })); assert.ok(!zelfToegevoegd({ provider: "manual", region: null }), "met de hand gestart: wordt net als eerst vervangen");
  assert.deepEqual([leesAdres("203.0.113.7"), leesAdres(" 203.0.113.7:17946 "), leesAdres("999.1.1.1"), leesAdres("thuis.nl"), leesAdres("1.2.3.4:0"), leesAdres("1.2.3.4; rm")],
    [{ ip: "203.0.113.7" }, { ip: "203.0.113.7", poort: 17946 }, null, null, null, null]);
});

test("een stille eigen server: wachten, of vervangen na de tijd die de eigenaar koos", () => {
  const eigen = { provider: "manual", region: "Thuis" }, gehuurd = { provider: "scaleway", region: "nl-ams-1" }, was = uitval.naUren;
  try {
    assert.deepEqual([wachtMs(eigen, 15), wachtMs(gehuurd, 15)], [Infinity, 15 * 60_000], "zonder keuze komt er niets betaalds");
    uitval.naUren = () => 4; assert.deepEqual([wachtMs(eigen, 15), wachtMs(eigen, 600), wachtMs(gehuurd, 15)], [4 * 3600e3, 10 * 3600e3, 15 * 60_000]);
  } finally { uitval.naUren = was; }
});

const mappen: string[] = [];
after(() => { for (const m of mappen) fs.rmSync(m, { recursive: true, force: true }); });
/** Het script draaien op een nagebootste machine: docker, systemctl en curl schrijven alleen op wat ze zouden doen. */
function machine(o: Partial<ScriptOpts> & { rol: ScriptOpts["rol"] }, nep: Record<string, string> = {}, vooraf?: (opt: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eigenscript-")), bin = path.join(dir, "bin"), opt = path.join(dir, "opt"), log = path.join(dir, "log"), sys = path.join(dir, "systemd");
  for (const d of [bin, opt, sys]) fs.mkdirSync(d); fs.writeFileSync(log, "");
  const schrijf = 'echo "$(basename "$0") $*" >> "$LOG"\n';
  const alle: Record<string, string> = { id: "echo 0", uname: '[ "$1" = -s ] && echo Linux || echo x86_64', "apt-get": schrijf, docker: schrijf, systemctl: schrijf, timedatectl: schrijf, sleep: "", ss: "", awk: 'case "$*" in *MemTotal*) echo 3900;; *) echo 90;; esac', dpkg: "echo amd64", findmnt: "echo /dev/sda1",
    ufw: `${schrijf}[ "$1" = status ] && echo "Status: active"; true`, curl: `${schrijf}while [ $# -gt 0 ]; do [ "$1" = -o ] && echo geheim > "$2"; shift; done; case "$(tail -1 "$LOG")" in *stand*) echo "klaar|Klaar.";; esac`, ...nep };
  for (const [n, s] of Object.entries(alle)) fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${s}\n`, { mode: 0o755 });
  vooraf?.(opt);
  const kind = o.rol === "getuige" ? "witness" as const : "data" as const, cfg = { clusterPort: 7946, domain: "test.nl" } as never;
  const script = installScript({ nodeId: "n-abc123", code: "ab".repeat(32), basis: "https://cloud.test.nl", eis: eisen(1e9, 7946).find((e) => e.rol === o.rol)!, clusterPort: 7946,
    compose: composeVan(cfg, kind, "ghcr.io/x/eigen-cloud@sha256:1", "ghcr.io/x/eigen-caddy@sha256:2"), prefix: "ghcr.io/x/", app: "ghcr.io/x/eigen-cloud@sha256:1", caddy: "ghcr.io/x/eigen-caddy@sha256:2", ...o });
  // Alleen de paden wijzen naar de nagebootste machine.
  const r = spawnSync("bash", { input: script.replaceAll("/opt/eigen", `${opt}/eigen`).replaceAll("/etc/systemd/system", sys), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log }, encoding: "utf8", timeout: 20_000 });
  const uit = { code: r.status, tekst: r.stdout, fout: r.stderr, log: fs.readFileSync(log, "utf8"), tmp: fs.statSync(path.join(opt, "eigen/tmp"), { throwIfNoEntry: false })?.mode, lees: (f: string) => { try { return fs.readFileSync(path.join(opt, "eigen", f), "utf8"); } catch { return null; } }, script };
  mappen.push(dir);
  return uit;
}

test("het script zet de cloud klaar en laat de rest van de machine met rust", () => {
  const r = machine({ rol: "reserve" });
  assert.equal(r.code, 0, r.tekst + r.fout); assert.equal(r.fout, ""); assert.match(r.tekst, /Klaar\./);
  assert.match(r.lees("docker-compose.yml")!, /# eigen-app\n[\s\S]*# eigen-caddy\n/); assert.match(r.lees("bootstrap.env")!, /^NODE_ID=n-abc123\nBOOTSTRAP_URL=file:\/\/\/data\/aansluiten\.enc\nJOIN_TOKEN=(ab){32}\n$/);
  assert.equal(r.tmp! & 0o7777, 0o1777, "de map die de containers als /tmp krijgen, bestaat en is voor iedereen schrijfbaar");
  assert.match(r.lees("data/Caddyfile")!, /^:80 \{\n\trespond/); assert.equal(r.lees("data/updater.json"), '{"v":2,"slot":false}\n', "een eigen machine krijgt geen slot van ons, en zegt dat ook"); assert.equal(r.lees("data/aansluiten.enc"), null, "opgeruimd zodra hij meedoet");
  for (const p of [25, 80, 443, 465, 993, 7946]) assert.match(r.log, new RegExp(`ufw allow ${p}/tcp`));
  for (const x of [/ssh/i.test(r.script.replace("Laat SSH", "")), r.script.includes("daemon.json"), r.script.includes("ufw --force enable"), r.script.includes("usermod")]) assert.equal(x, false, "blijft van SSH, Docker en de firewall af");

  const g = machine({ rol: "getuige" });
  assert.equal(g.code, 0, g.tekst + g.fout); assert.doesNotMatch(g.lees("docker-compose.yml")!, /eigen-caddy/); assert.doesNotMatch(g.log, /ufw allow 443|eigen-caddy/); assert.equal(g.lees("data/Caddyfile"), null);
});

const PI = '[ "$1" = -s ] && echo Linux || echo aarch64', OP_PI = { uname: PI, dpkg: "echo arm64" };
test("een Raspberry Pi: hetzelfde script, en het image voor zijn eigen soort processor", () => {
  const r = machine({ rol: "hoofd" }, { ...OP_PI, findmnt: "echo /dev/mmcblk0p2" });
  assert.equal(r.code, 0, r.tekst + r.fout); assert.equal(r.fout, ""); assert.match(r.tekst, /Let op: alles komt op een geheugenkaartje/); assert.match(r.log, /docker pull -q ghcr\.io\/x\/eigen-cloud@sha256:1\n/);
  assert.doesNotMatch(machine({ rol: "hoofd" }, OP_PI).tekst, /geheugenkaartje/); assert.doesNotMatch(machine({ rol: "getuige" }, { ...OP_PI, findmnt: "echo /dev/mmcblk0p2" }).tekst, /geheugenkaartje/);
  // De kopie in de eigen opslag is voor Intel en AMD. Een ARM-machine haalt dezelfde versie elders en noemt hem hetzelfde.
  const kopie = { rol: "reserve" as const, app: "eigen-cloud:1.5", caddy: "eigen-caddy:1.5", appUrl: "https://opslag/app.tgz", caddyUrl: "https://opslag/caddy.tgz", register: { app: "ghcr.io/x/eigen-cloud@sha256:5", caddy: "ghcr.io/x/eigen-caddy@sha256:6" } };
  const arm = machine(kopie, OP_PI); assert.equal(arm.code, 0, arm.tekst + arm.fout); assert.doesNotMatch(arm.log, /opslag\/app|docker load/);
  assert.match(arm.log, /docker pull -q ghcr\.io\/x\/eigen-cloud@sha256:5\ndocker tag ghcr\.io\/x\/eigen-cloud@sha256:5 eigen-cloud:1\.5\ndocker pull -q ghcr\.io\/x\/eigen-caddy@sha256:6\ndocker tag \S+ eigen-caddy:1\.5\n/);
  const pc = machine(kopie, { gunzip: "cat" }); assert.equal(pc.code, 0, pc.tekst + pc.fout); assert.match(pc.log, /opslag\/app\.tgz/); assert.match(pc.log, /docker load/); assert.doesNotMatch(pc.log, /docker (pull|tag)/);
  // Een cloud met een zelfgebouwd image heeft er geen voor ARM: dan een duidelijke fout, en niets gestart.
  const zelf = machine({ ...kopie, register: { app: "eigen-cloud:latest" } }, OP_PI); assert.equal(zelf.code, 1); assert.match(zelf.tekst, /Downloaden lukte niet/); assert.doesNotMatch(zelf.log, /compose up/);
});

test("het script weigert een machine die het niet kan, met uitleg en zonder iets te installeren", () => {
  const nee = (nep: Record<string, string>, tekst: RegExp, vooraf?: (opt: string) => void) => { const r = machine({ rol: "reserve" }, nep, vooraf); assert.equal(r.code, 1, r.tekst); assert.match(r.tekst, tekst); assert.doesNotMatch(r.log, /docker (pull|compose up)/); };
  nee({ id: "echo 1000" }, /sudo/);
  nee({ uname: '[ "$1" = -s ] && echo Linux || echo armv7l' }, /64-bits versie van Raspberry Pi OS/);
  nee({ uname: PI, dpkg: "echo armhf" }, /64-bits versie/); // een 64-bits kern met een 32-bits systeem eromheen
  nee({ uname: '[ "$1" = -s ] && echo Darwin || echo arm64' }, /Linux/);
  nee({ awk: 'case "$*" in *MemTotal*) echo 900;; *) echo 90;; esac' }, /minstens 2 GB/);
  nee({ awk: 'case "$*" in *MemTotal*) echo 3900;; *) echo 12;; esac' }, /minstens 25 GB/);
  nee({ ss: 'case "$*" in *:443*) echo LISTEN;; esac' }, /✗ 443\n[\s\S]*al in gebruik/);
  nee({}, /staat al een server/, (opt) => { fs.mkdirSync(path.join(opt, "eigen/data"), { recursive: true }); fs.writeFileSync(path.join(opt, "eigen/data/cluster.json"), "{}"); });
  assert.equal(machine({ rol: "getuige" }, { awk: 'case "$*" in *MemTotal*) echo 950;; *) echo 12;; esac' }).code, 0, "een scheidsrechter heeft weinig nodig");
});

test("echt: een eigen scheidsrechter en een eigen hoofdcloud sluiten aan met de code uit de app", { skip: process.env.SKIP_CLUSTER === "1", timeout: 280_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigenserver-")), root = path.resolve(import.meta.dirname, "..");
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [{ provider: "local", region: "ams", size: "s", country: "NL" }] });
  const pids: number[] = [];
  t.after(async () => { for (const p of pids) try { process.kill(-p, "SIGKILL"); } catch { /* al weg */ } await killAll(h); fs.rmSync(base, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${h.first.http}`, PW = "vier losse woorden achterelkaar";
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const stand = async (u = url) => (await api(u, "/api/cluster/eigen", { token })).json, nodes = async (u = url) => (await api(u, "/api/cluster/status", { token })).json.nodes as any[];
  const maak = (body: object) => api(url, "/api/security/eigen-server", { method: "POST", token, body: { land: "NL", password: PW, ...body } });
  const haal = (p: string, code: string) => fetch(url + p, { headers: { "x-code": code } });

  assert.equal((await api(url, "/api/cluster/eigen")).status, 401, "alleen de eigenaar"); assert.equal((await stand()).eisen.length, 3);
  assert.equal((await maak({ rol: "getuige", naam: "Thuis", password: "fout" })).status, 400);
  assert.equal((await maak({ rol: "getuige", naam: "x'; rm -rf /" })).status, 400); assert.equal((await maak({ rol: "getuige", naam: "Thuis", adres: "thuis.nl" })).status, 400);
  assert.equal((await stand()).lopend, null);

  // Een oude code werkt niet meer zodra er een nieuwe is.
  const cw = await freePort(), oud = (await maak({ rol: "getuige", naam: "Thuis", adres: `127.0.0.1:${cw}` })).json.code, codeW = (await maak({ rol: "getuige", naam: "Thuis", adres: `127.0.0.1:${cw}` })).json.code;
  for (const slecht of [oud, "0".repeat(64), "", codeW.slice(1)]) { assert.match(await (await haal("/api/aansluiten", slecht)).text(), /^echo 'Deze opdracht is verlopen/); assert.equal((await haal("/api/aansluiten/instelling", slecht)).status, 403); }
  assert.equal((await stand()).lopend.fase, "wacht"); assert.ok(!JSON.stringify(await stand()).includes(codeW), "de code zie je maar één keer");

  /** Wat het script op de machine doet, zonder Docker. */
  const sluitAan = async (naam: string, code: string, cl: number) => {
    const script = await (await haal("/api/aansluiten", code)).text(), dir = path.join(base, naam), data = path.join(dir, "data"); fs.mkdirSync(data, { recursive: true });
    execFileSync("bash", ["-n"], { input: script }); assert.equal((await stand()).lopend.fase, "bezig");
    const r = await haal("/api/aansluiten/instelling", code); assert.equal(r.status, 200);
    const enc = Buffer.from(await r.arrayBuffer()); assert.ok(!enc.includes("clusterPort"), "versleuteld"); fs.writeFileSync(path.join(data, "aansluiten.enc"), enc);
    const http = await freePort(), log = fs.openSync(path.join(dir, "node.log"), "a");
    const kind = spawn(process.execPath, [path.join(root, "scripts/supervise.mjs"), path.join(root, "src/main.ts")], { cwd: root, detached: true, stdio: ["ignore", log, log],
      env: { ...process.env, NODE_ID: /NODE_ID=(\S+)/.exec(script)![1], JOIN_TOKEN: code, BOOTSTRAP_URL: `file://${path.join(data, "aansluiten.enc")}`, DATA_DIR: data, HTTP_PORT: String(http), SMTP_PORT: String(await freePort()), CLUSTER_PORT: String(cl), CLUSTER_CONFIG: "", CLUSTER_FAST: "1" } });
    kind.unref(); pids.push(kind.pid!);
    await waitFor(`${naam} doet mee`, async () => (await (await haal("/api/aansluiten/stand", code)).text()).startsWith("klaar|"), 90_000, 500);
    return { http, data };
  };
  const w = await sluitAan("thuis", codeW, cw);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(w.data, "cluster.json"), "utf8")).masterKey, "een scheidsrechter krijgt de hoofdsleutel niet");
  await waitFor("opgeruimd", async () => !(await stand()).lopend);
  assert.equal((await haal("/api/aansluiten/instelling", codeW)).status, 403, "de code is op");
  assert.deepEqual((await stand()).servers.filter((s: any) => s.eigennaam).map((s: any) => [s.eigennaam, s.rol, s.land]), [["Thuis", "getuige", "NL"]]);
  assert.equal((await maak({ rol: "reserve", naam: "thuis" })).status, 409, "namen zijn uniek");

  // De eerste server staat ook op 127.0.0.1, en achter één adres past er maar één.
  assert.equal((await maak({ rol: "hoofd", naam: "Kantoor", adres: "127.0.0.1:7999" })).status, 409);
  const ch = await freePort(), codeH = (await maak({ rol: "hoofd", naam: "Kantoor", adres: `127.0.0.2:${ch}` })).json.code;
  const k = await sluitAan("kantoor", codeH, ch), nieuw = `http://127.0.0.1:${k.http}`;
  await waitFor("hoofdcloud", async () => (await nodes(nieuw).catch(() => []))?.find((n) => n.place === "Eigen server Kantoor")?.isLeader, 60_000, 500);
  assert.equal((await stand(nieuw)).servers.find((s: any) => s.eigennaam === "Kantoor").rol, "hoofd");

  // Valt de scheidsrechter weg, dan komt er geen betaalde server voor in de plaats.
  process.kill(-pids[0], "SIGKILL"); await new Promise((r) => setTimeout(r, 14_000));
  assert.deepEqual((await nodes(nieuw)).filter((n) => !["removed", "failed"].includes(n.status)).map((n) => n.provider), ["manual", "manual", "manual"]);
});
