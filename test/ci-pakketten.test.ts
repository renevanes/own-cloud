/** Een trage pakketserver houdt een controle niet lang op: kort proberen, dan naar een andere (scripts/ci-pakketten.sh). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const map = fs.mkdtempSync(path.join(os.tmpdir(), "pakketten-")), servers = path.join(map, "servers.txt"), logboek = path.join(map, "log");
test.after(() => fs.rmSync(map, { recursive: true, force: true }));
const zet = (naam: string, inhoud: string) => fs.writeFileSync(path.join(map, naam), `#!/usr/bin/env bash\n${inhoud}\n`, { mode: 0o755 });
zet("sudo", 'exec "$@"'); zet("dpkg", ""); zet("sleep", "");
// Niet echt wachten: `timeout -k 10 <tijd> apt-get …` schrijft op hoeveel tijd er was en wat er gevraagd werd.
zet("timeout", `wat=update; [[ " $* " == *" install "* ]] && wat=installeren; [[ " $* " == *" --download-only "* ]] && wat=ophalen
echo "$wat $3" >> "${logboek}"
if [ "$TRAAG" = alles ] || { [ "$TRAAG" = "$wat" ] && grep -q azure "${servers}"; }; then exit 124; fi`);

/** Welke server is traag, en waarbij? Geeft terug wat er gebeurde. */
function draai(traag: string) {
  fs.writeFileSync(servers, "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttp://archive.ubuntu.com/ubuntu/\tpriority:2\n"); fs.writeFileSync(logboek, "");
  const r = spawnSync("scripts/ci-pakketten.sh", ["ffmpeg"], { encoding: "utf8", env: { ...process.env, PATH: `${map}:${process.env.PATH}`, APT_SERVERS: servers, TRAAG: traag } });
  return { goed: r.status === 0, stappen: fs.readFileSync(logboek, "utf8").trim().split("\n"), azure: fs.readFileSync(servers, "utf8").includes("azure") };
}

test("gewoon: lijst, ophalen en installeren in één keer, bij de server van GitHub", () => {
  assert.deepEqual(draai(""), { goed: true, stappen: ["update 30", "ophalen 30", "installeren 180"], azure: true });
});

test("is die server traag, dan gaat het snel naar een andere, met ruim de tijd", () => {
  assert.deepEqual(draai("update"), { goed: true, stappen: ["update 30", "update 90", "ophalen 180", "installeren 180"], azure: false });
  assert.deepEqual(draai("ophalen"), { goed: true, stappen: ["update 30", "ophalen 30", "update 90", "ophalen 180", "installeren 180"], azure: false });
});

test("lukt het nergens, dan stopt het na drie pogingen met een fout", () => {
  assert.deepEqual(draai("alles"), { goed: false, stappen: ["update 30", "update 90", "update 90"], azure: false });
});
