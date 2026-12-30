/** Een nagebootst kastje: het deel buiten de containers (kastje/host) met nagebootste opdrachten in PATH en een nagebootste Docker. */
import { after } from "node:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./cluster.js";

export const HOST = path.resolve(import.meta.dirname, "../../kastje/host"), KAN = ["python3", "openssl"].every((c) => spawnSync(c, ["--help"]).error === undefined);
export const APP = `ghcr.io/renevanes/eigen-cloud@sha256:${"a".repeat(64)}`, CADDY = `ghcr.io/renevanes/eigen-caddy@sha256:${"b".repeat(64)}`, SCHIJF = "1f2e3d4c-aaaa-bbbb-cccc-0123456789ab";
const opruimen: (() => void)[] = []; after(() => opruimen.forEach((f) => f()));

export function kastje(o: { mislukt?: number; met?: string; env?: Record<string, string>; schijven?: object[] } = {}) {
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
    ...(o.schijven ?? []), ...(er ? [{ name: "sda", path: "/dev/sda", type: "disk", size: 5e11, vendor: "Samsung ", model: "SSD T7", mountpoints: [null], children: [{ path: "/dev/sda1", uuid: SCHIJF, label: null, fstype: "exfat", size: 5e11, mountpoints: [null], ...over }] }] : []),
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
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, EIGEN_ROOT: root, EIGEN_AVAHI: p("avahi"), EIGEN_SCHERM: p("scherm.txt"), DOCKER_SOCK: sock, EIGEN_ZONDER_VERVERSEN: "1", EIGEN_RONDE: "0.5", EIGEN_POORT: "0", ...o.env };
  const start = () => { const uit = fs.openSync(p("uitvoer.txt"), "a"); kind = spawn("python3", ["-I", path.join(HOST, "kastje.py")], { env, stdio: ["ignore", uit, uit] }); };
  const stop = async () => { const k = kind; kind = null; if (k && k.exitCode === null) { k.kill("SIGKILL"); await new Promise((r) => k.once("exit", r)); } };
  opruimen.push(() => { kind?.kill("SIGKILL"); docker.close(); fs.rmSync(root, { recursive: true, force: true }); });
  fs.writeFileSync(p("scherm.txt"), "");
  const lees = (...x: string[]) => fs.readFileSync(p(...x), "utf8"), stand = () => JSON.parse(lees("brug", "stand.json"));
  const vraag = async (o: object) => {
    const id = crypto.randomUUID(); fs.writeFileSync(p("brug", "opdracht.json"), JSON.stringify({ id, ...o }));
    return await waitFor("antwoord op een briefje", () => { const u = JSON.parse(lees("brug", "uitslag.json")); return u.id === id && u; }, 20_000, 100) as { ok: boolean; fout: string | null };
  };
  return { root, p, nep, start, stop, lees, stand, vraag, schijf, gehaald, gedaan: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "") };
}
