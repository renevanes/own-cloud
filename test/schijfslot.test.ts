/**
 * Het slot op de map met gegevens (schijfslot in cloudinit.ts), met het echte script op een echte schijf in een bestand. Dat kan alleen als
 * root op Linux met fscrypt; anders wordt het overgeslagen (in de CI draait het via sudo).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { schijfslot, userData } from "../src/cluster/cloudinit.js";

const root = process.getuid?.() === 0 ? [] : ["sudo", "-n"];
const als = (cmd: string[], opts: object = {}) => { const [c, ...a] = [...root, ...cmd]; return spawnSync(c, a, { encoding: "utf8", ...opts }); };
const script = () => /<<'SLOT'\n([\s\S]*?)\nSLOT\n/.exec(schijfslot())![1];

test("opstartscript: eerst het slot, dan pas de map; en een getuige heeft het niet nodig", () => {
  const c = { cluster: "c", domain: "vanes.nl", clusterPort: 7946, image: { ref: "ghcr.io/x/app:1" } } as never, o = { nodeId: "n-1", bootstrapUrl: "u", joinToken: "t" };
  const data = userData(c, { ...o, kind: "data" });
  assert.ok(data.indexOf("eigen-slot maak") > 0 && data.indexOf("eigen-slot maak") < data.indexOf("mkdir -p /opt/eigen/data"));
  assert.match(data, /\/opt\/eigen\/tmp:\/tmp/, "tijdelijke bestanden ook achter het slot");
  assert.doesNotMatch(userData(c, { ...o, kind: "witness" }), /eigen-slot maak/);
  for (const s of [data, script()]) assert.equal(spawnSync("bash", ["-n"], { input: s }).status, 0, "geldig script");
});

test("maken, op slot, en na een herstart weer open", { skip: als(["sh", "-c", "command -v fscrypt && command -v mkfs.ext4 && test -e /dev/loop-control"]).status !== 0 && "vraagt root en fscrypt" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schijfslot-")), img = path.join(tmp, "schijf"), mnt = path.join(tmp, "mnt"), sh = path.join(tmp, "eigen-slot"), map = path.join(mnt, "eigen");
  let sleutel = "", keer = 0;
  const bron = http.createServer((req, res) => { keer++; assert.ok(req.socket.remotePort! < 1024); res.writeHead(sleutel ? 200 : 404).end(sleutel); });
  await new Promise<void>((r) => bron.listen(0, "127.0.0.1", r));
  const draai = (...a: string[]) => new Promise<number | null>((klaar) => {
    const [c, ...rest] = [...root, "env", `EIGEN_SLOT_MAP=${map}`, `EIGEN_SLOT_URL=http://127.0.0.1:${(bron.address() as AddressInfo).port}/s`, "bash", sh, ...a];
    spawn(c, rest, { stdio: "ignore" }).on("exit", klaar);
  });
  const koppel = () => assert.equal(als(["mount", "-o", "loop", img, mnt]).status, 0), los = () => assert.equal(als(["umount", mnt]).status, 0);
  try {
    fs.writeFileSync(sh, script()); fs.mkdirSync(mnt); execFileSync("truncate", ["-s", "64M", img]); execFileSync("mkfs.ext4", ["-q", img]); koppel();
    assert.equal(await draai("maak"), 1, "geen sleutel van de aanbieder: dan geen slot");
    sleutel = "ab".repeat(32); assert.equal(await draai("maak"), 0);
    assert.equal(als(["sh", "-c", `echo zeergeheim > ${map}/brief.txt`]).status, 0); los();
    assert.ok(!fs.readFileSync(img).includes("zeergeheim") && !fs.readFileSync(img).includes("brief.txt"), "niets leesbaars op de schijf");
    // Na een herstart: eerst geeft de aanbieder nog geen antwoord, dan wel.
    koppel(); assert.notEqual(als(["cat", `${map}/brief.txt`]).status, 0); const s = sleutel; sleutel = ""; keer = 0;
    const open = draai(); while (keer < 1) await new Promise((r) => setTimeout(r, 50)); sleutel = s;
    assert.equal(await open, 0); assert.equal(als(["cat", `${map}/brief.txt`]).stdout, "zeergeheim\n");
    assert.equal(await draai(), 0, "al open: niets te doen"); los();
  } finally { als(["umount", mnt]); bron.close(); bron.closeAllConnections(); als(["rm", "-rf", tmp]); }
});
