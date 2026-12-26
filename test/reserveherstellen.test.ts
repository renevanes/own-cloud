/** 'reserve-herstellen': een server waarvan de cloud niet opkomt zet zelf de nieuwste versie erop. Er gaan geen gegevens weg. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { herstelScript, herstelServer, herstelUserData } from "../src/console/reserveherstellen.js";
import { caddyfile, updaterScript } from "../src/cluster/cloudinit.js";
import { makeStore } from "../src/cluster/stores.js";

const d = (x: string) => `sha256:${x.repeat(64)}`, APP = `ghcr.io/rene/eigen-cloud@${d("a")}`, CADDY = `ghcr.io/rene/eigen-caddy@${d("b")}`;
const tmp = (t: { after(f: () => void): void }) => { const m = fs.mkdtempSync(path.join(os.tmpdir(), "herstel-")); t.after(() => fs.rmSync(m, { recursive: true, force: true })); return m; };

test("het script: verslag, alleen halve mappen weg, nieuwe versie erop, en weer een verslag", (t) => {
  const root = tmp(t), bin = path.join(root, "bin"), log = path.join(root, "calls.log");
  for (const m of ["bin", "data/orphans/1", "data/restore-abc123", "data/delen-abc123", "data/restore-van-mij", "data/mail"]) fs.mkdirSync(path.join(root, m), { recursive: true });
  for (const f of ["data/orphans/1/eigen-cloud.sqlite", "data/restore-abc123/0.sqlite", "data/mail/1.eml", "data/eigen-cloud.sqlite"]) fs.writeFileSync(path.join(root, f), "x");
  fs.writeFileSync(path.join(root, "update-allowed"), "ghcr.io/rene/\n");
  const compose = path.join(root, "docker-compose.yml"), oud = "services:\n  app:\n    image: ghcr.io/rene/eigen-cloud@oud  # eigen-app\n  caddy:\n    image: ghcr.io/rene/eigen-caddy@oud  # eigen-caddy\n";
  fs.writeFileSync(compose, oud); fs.writeFileSync(path.join(root, "eigen-update.sh"), "#!/bin/bash\necho oud\n", { mode: 0o700 });
  fs.writeFileSync(path.join(root, "data/Caddyfile"), caddyfile({ domain: "voorbeeld.nl", dns: [] } as never)!);
  const nep = (naam: string, inhoud: string) => fs.writeFileSync(path.join(bin, naam), `#!/bin/bash\n${inhoud}\n`, { mode: 0o755 });
  nep("docker", `echo "docker $*" >> "${log}"; exit 0`); for (const n of ["sleep", "apt-get", "journalctl", "systemctl"]) nep(n, "exit 0");
  nep("curl", `echo "curl $*" >> "${log}"; while [ $# -gt 0 ]; do [ "$1" = -T ] && cat "$2" > "${root}/verslag-$(grep -c -- -T "${log}")"; shift; done; exit 0`);
  const draai = (app: string) => {
    fs.writeFileSync(path.join(root, "s.sh"), herstelScript({ app, caddy: CADDY, versie: "1.173", verslagen: ["https://o/1?a=1&b=2", "https://o/2"], door: { ip: "192.0.2.7", host: "cloud.voorbeeld.nl" } }));
    const r = spawnSync("bash", [path.join(root, "s.sh")], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, EIGEN_ROOT: root, EIGEN_ZONDER_SWAP: "1", EIGEN_KEREN: "2" }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  draai(`ghcr.io/iemand-anders/x@${d("c")}`);
  assert.equal(fs.readFileSync(compose, "utf8"), oud, "alleen software uit de eigen map"); assert.ok(fs.existsSync(path.join(root, "data/restore-abc123")));

  fs.rmSync(log); draai(APP);
  assert.match(fs.readFileSync(compose, "utf8"), new RegExp(`${APP}  # eigen-app[^]*${CADDY}  # eigen-caddy`));
  assert.deepEqual(fs.readdirSync(path.join(root, "data")).sort(), ["Caddyfile", "eigen-cloud.sqlite", "mail", "orphans", "restore-van-mij"], "niets van de gebruiker weg");
  assert.ok(fs.existsSync(path.join(root, "data/orphans/1/eigen-cloud.sqlite")));
  assert.match(fs.readFileSync(path.join(root, "data/Caddyfile"), "utf8"), /\n\t@door not header X-Eigen-Door \*\n[^]*https:\/\/192\.0\.2\.7:443 \{\n\t\t\theader_up Host \{host\}\n[^]*tls_server_name cloud\.voorbeeld\.nl\n[^]*\n\thandle \{\n\t\treverse_proxy 127\.0\.0\.1:3000\n\t\}\n\}\n$/);
  assert.match(fs.readFileSync(log, "utf8"), /compose stop[^]*pull -q[^]*compose up -d/);
  // Het updatescript van een oude server gaat mee: anders ruimt die nooit oude versies op.
  assert.equal(fs.readFileSync(path.join(root, "eigen-update.sh"), "utf8"), `${updaterScript()}\n`); assert.equal(fs.statSync(path.join(root, "eigen-update.sh")).mode & 0o777, 0o700);
  assert.match(fs.readFileSync(path.join(root, "verslag-2"), "utf8"), /versie 1\.173 staat klaar[^]*je cloud antwoordt/);
});

test("de server krijgt de opdracht, start opnieuw, en de opdracht gaat daarna weer weg", async (t) => {
  const store = makeStore({ name: "a", type: "fs", purpose: "backup", dir: tmp(t) }), stappen: string[] = [];
  store.presignPut = (k: string) => `https://opslag/${k}`;
  let script = "";
  const r = await herstelServer({
    app: APP, caddy: CADDY, versie: "1.173", stores: [store], log: (s) => stappen.push(s), wachtMs: 5, maxWachtMs: 3000,
    zet: async (u) => { stappen.push("zet"); assert.match(u, /^#cloud-config\nbootcmd:\n/); script = Buffer.from(/echo (\S+) \|/.exec(u)![1], "base64").toString("utf8"); },
    herstart: async () => { stappen.push("herstart"); for (const m of script.matchAll(/verslag 'https:\/\/opslag\/(herstel\/\w+-\d\.txt)'/g)) await store.put(m[1], Buffer.from(`uit ${m[1].at(-5)}`)); },
    wis: async () => { stappen.push("wis"); }, leeft: async () => true,
  });
  assert.equal(r.ok, true); assert.ok(r.verslag.includes("uit 1") && r.verslag.includes("uit 2"));
  assert.deepEqual([stappen[0], stappen[1], stappen.at(-1)], ["zet", "herstart", "wis"]);
  assert.throws(() => herstelScript({ app: "ghcr.io/rene/x:latest", caddy: null, versie: "1", verslagen: ["a", "b"] }), /Ongeldige/);
  assert.ok(herstelUserData("x").split("\n").every((l) => !l.includes("\t")));
});
