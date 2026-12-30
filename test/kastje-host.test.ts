/**
 * Het deel van een kastje dat buiten de container draait (kastje/host/kastje.py), met nagebootste opdrachten en een nagebootste Docker: ophalen en starten,
 * het certificaat met zijn controlecode, een schijf erbij en eruit getrokken, en een cloud die iets vraagt wat niet mag.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./helpers/cluster.js";

const HOST = path.resolve(import.meta.dirname, "../kastje/host"), KAN = ["python3", "openssl"].every((c) => spawnSync(c, ["--help"]).error === undefined);
const APP = `ghcr.io/renevanes/eigen-cloud@sha256:${"a".repeat(64)}`, CADDY = `ghcr.io/renevanes/eigen-caddy@sha256:${"b".repeat(64)}`, SCHIJF = "1f2e3d4c-aaaa-bbbb-cccc-0123456789ab";
const opruimen: (() => void)[] = []; after(() => opruimen.forEach((f) => f()));

function kastje(o: { mislukt?: number; met?: string } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kastjehost-")), bin = path.join(root, "bin"), log = path.join(root, "gedaan.log"), p = (...x: string[]) => path.join(root, ...x);
  for (const m of ["bin", "avahi", "mounts", "er"]) fs.mkdirSync(p(m));
  const nep = (naam: string, inhoud: string) => fs.writeFileSync(path.join(bin, naam), `#!/bin/bash\n${inhoud}\n`, { mode: 0o755 });
  nep("ip", `case "$*" in *route*) echo '[{"prefsrc":"192.168.1.20"}]';; *) echo '[{"ifname":"docker0","addr_info":[{"family":"inet","local":"172.17.0.1","scope":"global"}]},{"ifname":"wlan0","addr_info":[{"family":"inet","local":"192.168.1.9","scope":"global"}]},{"ifname":"eth0","addr_info":[{"family":"inet","local":"192.168.1.20","scope":"global"}]}]';; esac`);
  nep("docker", `echo "docker $*" >> "${log}"
case "$*" in
  *RepoDigests*eigen-cloud*) echo '["${APP}"]';; *RepoDigests*eigen-caddy*) echo '["ander/iets@sha256:1","${CADDY}"]';;
  "image inspect"*eigen-cloud*) [ -f "${root}/er/app" ];; "image inspect"*eigen-caddy*) [ -f "${root}/er/caddy" ];;
esac`);
  nep("lsblk", `cat "${root}/lsblk.json"`);
  nep("mount", `echo "mount $*" >> "${log}"; [ -f "${root}/niet-aan" ] && { echo stuk >&2; exit 32; }; touch "${root}/mounts/$(basename "\${@: -1}")"`);
  nep("umount", `echo "umount $*" >> "${log}"; rm "${root}/mounts/$(basename "\${@: -1}")"`);
  nep("mountpoint", `[ -e "${root}/mounts/$(basename "\${@: -1}")" ]`);
  nep("timedatectl", "echo yes"); nep("sync", ""); nep("chattr", `echo "chattr $*" >> "${log}"`); nep("systemctl", `echo "systemctl $*" >> "${log}"`); nep("qrencode", 'echo "QR ${@: -1}"');
  const schijf = (er: boolean, over: object = {}) => fs.writeFileSync(p("lsblk.json"), JSON.stringify({ blockdevices: [
    { name: "mmcblk0", path: "/dev/mmcblk0", type: "disk", size: 32e9, mountpoints: [null], children: [{ path: "/dev/mmcblk0p2", uuid: "root-uuid", fstype: "ext4", size: 31e9, mountpoints: ["/"] }] },
    ...(er ? [{ name: "sda", path: "/dev/sda", type: "disk", size: 5e11, vendor: "Samsung ", model: "SSD T7", mountpoints: [null], children: [{ path: "/dev/sda1", uuid: SCHIJF, label: null, fstype: "exfat", size: 5e11, mountpoints: [null], ...over }] }] : []),
  ] }));
  schijf(false);
  // Docker zelf: een image ophalen over zijn socket, met voortgang per laag.
  let mis = o.mislukt ?? 0; const gehaald: string[] = [], sock = p("docker.sock");
  const docker = http.createServer((q, s) => {
    const u = new URL(q.url!, "http://docker"), naam = u.searchParams.get("fromImage")!; gehaald.push(`${naam}:${u.searchParams.get("tag")}`);
    if (mis-- > 0) { s.statusCode = 500; return void s.end(JSON.stringify({ message: o.met ?? "dial tcp: lookup ghcr.io: no such host" })); }
    s.write(`${JSON.stringify({ status: "Downloading", id: "laag1", progressDetail: { current: 40, total: 100 } })}\n`);
    setTimeout(() => { fs.writeFileSync(p("er", naam.endsWith("eigen-cloud") ? "app" : "caddy"), ""); s.end(`${JSON.stringify({ status: "Pull complete", id: "laag1" })}\n`); }, 300);
  }).listen(sock);
  let kind: ChildProcess | null = null;
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, EIGEN_ROOT: root, EIGEN_AVAHI: p("avahi"), EIGEN_SCHERM: p("scherm.txt"), DOCKER_SOCK: sock, EIGEN_ZONDER_VERVERSEN: "1", EIGEN_RONDE: "0.5" };
  const start = () => { const uit = fs.openSync(p("uitvoer.txt"), "a"); kind = spawn("python3", ["-I", path.join(HOST, "kastje.py")], { env, stdio: ["ignore", uit, uit] }); };
  const stop = async () => { const k = kind; kind = null; if (k && k.exitCode === null) { k.kill("SIGKILL"); await new Promise((r) => k.once("exit", r)); } };
  opruimen.push(() => { kind?.kill("SIGKILL"); docker.close(); fs.rmSync(root, { recursive: true, force: true }); });
  fs.writeFileSync(p("scherm.txt"), "");
  const lees = (...x: string[]) => fs.readFileSync(p(...x), "utf8"), stand = () => JSON.parse(lees("brug", "stand.json"));
  const vraag = async (o: object) => {
    const id = crypto.randomUUID(); fs.writeFileSync(p("brug", "opdracht.json"), JSON.stringify({ id, ...o }));
    return await waitFor("antwoord op een briefje", () => { const u = JSON.parse(lees("brug", "uitslag.json")); return u.id === id && u; }, 20_000, 100) as { ok: boolean; fout: string | null };
  };
  return { root, p, start, stop, lees, stand, vraag, schijf, gehaald, gedaan: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "") };
}

test("de eerste keer: ophalen met voortgang, vaste versies, en een scherm met een code", { skip: !KAN }, async () => {
  const k = kastje(); k.start();
  await waitFor("ophalen in beeld", () => /"fase": "ophalen", "deel": 0.4/.test(k.lees("web", "wacht", "stand.json")), 20_000, 50);
  await waitFor("klaar", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  assert.deepEqual(k.gehaald, ["ghcr.io/renevanes/eigen-caddy:latest", "ghcr.io/renevanes/eigen-cloud:latest"]);
  const c = k.lees("docker-compose.yml"); assert.ok(c.includes(`    image: ${APP}  # eigen-app\n`) && c.includes(`    image: ${CADDY}  # eigen-caddy\n`), "bijwerken rekent op deze regels"); assert.ok(!c.includes("{{")); assert.equal(c.match(/cap_drop: \[ALL\]/g)?.length, 2);
  assert.equal(k.lees("update-allowed").trim(), "ghcr.io/renevanes/");
  const s = k.stand(), echt = new crypto.X509Certificate(k.lees("web", "kastje.crt")).fingerprint256.replace(/:/g, "").toLowerCase();
  assert.equal(s.vinger, echt); assert.match(s.code, /^[A-Z2-7]{4} [A-Z2-7]{4}$/); assert.deepEqual(s.adressen, ["192.168.1.20", "192.168.1.9"], "de gewone verbinding eerst, en Docker telt niet");
  assert.equal(fs.statSync(k.p("web", "kastje.key")).mode & 0o077, 0); assert.ok(k.lees("avahi", "eigen-cloud.service").includes(`vinger=${echt}`));
  await waitFor("het scherm", () => k.lees("scherm.txt").includes(`#a=192.168.1.20&v=${echt}`) && k.lees("scherm.txt").includes(s.code), 10_000, 100);
  // Uit en weer aan: hetzelfde certificaat, en niets opnieuw ophalen.
  await k.stop(); fs.unlinkSync(k.p("brug", "stand.json")); k.start(); await waitFor("weer klaar", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  assert.equal(k.stand().vinger, echt); assert.equal(k.gehaald.length, 2); await k.stop();
});

test("zonder internet wacht het kastje, en gaat het daarna vanzelf verder", { skip: !KAN }, async () => {
  const k = kastje({ mislukt: 1 }); k.start();
  await waitFor("zegt dat er geen internet is", () => /"internet"/.test(k.lees("web", "wacht", "stand.json")) && /Wachten op internet/.test(k.lees("scherm.txt")), 20_000, 50);
  await waitFor("toch klaar", () => fs.existsSync(k.p("brug", "stand.json")), 30_000, 100); await k.stop();
});

test("een te klein kaartje heet geen storing van het internet", { skip: !KAN }, async () => {
  const k = kastje({ mislukt: 9, met: "failed to extract layer: write /var/lib/containerd/x: no space left on device" }); k.start();
  await waitFor("zegt dat het niet past", () => /"vol"/.test(k.lees("web", "wacht", "stand.json")) && /minstens 64 GB/.test(k.lees("scherm.txt")), 20_000, 50);
  assert.ok(k.lees("web", "wacht", "wacht.html").includes("vol:")); await k.stop();
});

test("een schijf kiezen, eruit trekken en weer terug", { skip: !KAN }, async () => {
  const k = kastje(); k.schijf(true); k.start(); await waitFor("klaar", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  assert.deepEqual(k.stand().schijven.map((s: any) => [s.id, s.naam, s.kan, s.gekozen]), [[SCHIJF, "Samsung SSD T7", true, false]], "het kaartje zelf staat er niet bij");
  assert.ok(!k.gedaan().includes("mount "), "niets aankoppelen zonder dat iemand het koos");
  assert.equal((await k.vraag({ doe: "schijf", schijf: SCHIJF })).ok, true);
  assert.match(k.gedaan(), new RegExp(`mount -t exfat -o nosuid,nodev,noexec,noatime,uid=0,gid=0,umask=077 /dev/sda1 .*/schijven/${SCHIJF}`));
  assert.match(k.gedaan(), new RegExp(`chattr \\+i .*/schijven/${SCHIJF}`), "de lege map eronder gaat op slot");
  await waitFor("aan", () => k.stand().schijven[0]?.aan, 20_000, 100);
  k.schijf(false); await waitFor("eruit", () => /umount -l/.test(k.gedaan()) && !k.stand().schijven.length, 25_000, 100);
  k.schijf(true); await waitFor("en weer terug", () => k.stand().schijven[0]?.aan, 25_000, 100);
  assert.equal((await k.vraag({ doe: "los", schijf: SCHIJF })).ok, true); assert.deepEqual(JSON.parse(k.lees("schijven.json")), []);
  fs.writeFileSync(k.p("niet-aan"), ""); assert.deepEqual([(await k.vraag({ doe: "schijf", schijf: SCHIJF })).fout, JSON.parse(k.lees("schijven.json"))], ["aankoppelen", []]);
  await k.stop();
});

test("de cloud kan niet meer dan de paar opdrachten die er zijn", { skip: !KAN }, async () => {
  const k = kastje(); k.schijf(true); k.start(); await waitFor("klaar", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  for (const o of [{ doe: "sh", schijf: "x" }, { doe: "schijf", schijf: "../../etc" }, { doe: "schijf", schijf: "root-uuid; reboot" }, { doe: "schijf" }]) assert.equal((await k.vraag(o)).fout, "onbekend", JSON.stringify(o));
  assert.equal((await k.vraag({ doe: "schijf", schijf: "root-uuid" })).fout, "weg", "de schijf waar het kastje zelf op draait is geen keuze");
  // Een verwijzing op de plek van een bestand: niet lezen, en niet overschrijven waar hij heen wijst.
  const buiten = k.p("buiten.txt"); fs.writeFileSync(buiten, "blijft"); fs.unlinkSync(k.p("brug", "opdracht.json")); fs.writeFileSync(k.p("echt.json"), JSON.stringify({ id: "zomaar-een-briefje", doe: "uit" })); fs.symlinkSync(k.p("echt.json"), k.p("brug", "opdracht.json"));
  for (const n of ["uitslag.json", ".uitslag.json.nieuw", "stand.json", ".stand.json.nieuw"]) { fs.rmSync(k.p("brug", n), { force: true }); fs.symlinkSync(buiten, k.p("brug", n)); }
  await new Promise((r) => setTimeout(r, 2500)); assert.ok(!k.gedaan().includes("poweroff"));
  fs.unlinkSync(k.p("brug", "opdracht.json")); fs.unlinkSync(k.p("brug", "uitslag.json")); fs.writeFileSync(k.p("brug", "uitslag.json"), "{}");
  assert.equal((await k.vraag({ doe: "uit" })).ok, true); await waitFor("uit", () => k.gedaan().includes("systemctl poweroff"), 10_000, 100); assert.equal(fs.readFileSync(buiten, "utf8"), "blijft");
  // Na opnieuw aanzetten ligt het briefje er nog: dat mag hij niet nog eens doen.
  const n = k.gedaan().split("poweroff").length; await k.stop(); fs.rmSync(k.p("brug", "stand.json")); k.start(); await waitFor("weer aan", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  await new Promise((r) => setTimeout(r, 2500)); assert.equal(k.gedaan().split("poweroff").length, n); await k.stop();
});
