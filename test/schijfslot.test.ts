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
import { metSleutel } from "../src/cluster/adapters/slot.js";

const root = process.getuid?.() === 0 ? [] : ["sudo", "-n"];
const als = (cmd: string[], opts: object = {}) => { const [c, ...a] = [...root, ...cmd]; return spawnSync(c, a, { encoding: "utf8", ...opts }); };
const script = () => /<<'SLOT'\n([\s\S]*?)\nSLOT\n/.exec(schijfslot())![1];

test("opstartscript: eerst het slot, dan pas de map; en een getuige heeft het niet nodig", () => {
  const c = { cluster: "c", domain: "vanes.nl", clusterPort: 7946, image: { ref: "ghcr.io/x/app:1" } } as never, o = { nodeId: "n-1", bootstrapUrl: "u", joinToken: "t" };
  const data = userData(c, { ...o, kind: "data" });
  assert.ok(data.indexOf("eigen-slot maak") > 0 && data.indexOf("eigen-slot maak") < data.indexOf("mkdir -p /opt/eigen/data"));
  assert.match(data, /\/opt\/eigen\/tmp:\/tmp/, "tijdelijke bestanden ook achter het slot");
  assert.doesNotMatch(userData(c, { ...o, kind: "witness" }), /eigen-slot maak/);
  // Hetzner en OVHcloud: de sleutel is de laatste regel van het script, elke keer een andere, en alleen waar er een slot komt.
  const met = metSleutel(data); assert.match(met, /\n# eigen-slot [0-9a-f]{64}\n$/); assert.notEqual(met, metSleutel(data)); assert.ok(met.startsWith(data) && met.length < 32 * 1024);
  const getuige = userData(c, { ...o, kind: "witness" }); assert.equal(metSleutel(getuige), getuige);
  for (const s of [data, met, script()]) assert.equal(spawnSync("bash", ["-n"], { input: s }).status, 0, "geldig script");
});

test("opruimen: de kopie van het opstartscript gaat weg, en cloud-init richt de server daarna niet nog eens in", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schijfslot-")), sh = path.join(tmp, "eigen-slot"), inst = path.join(tmp, "var/lib/cloud/instances/42/scripts"), uit = path.join(tmp, "etc/cloud/cloud-init.disabled");
  const doe = () => spawnSync("bash", [sh, "opruimen"], { env: { ...process.env, EIGEN_SLOT_CLOUDINIT: tmp } }).status;
  try {
    fs.writeFileSync(sh, script()); fs.mkdirSync(inst, { recursive: true }); fs.writeFileSync(path.join(inst, "part-001"), "# eigen-slot geheim"); fs.symlinkSync("instances/42", path.join(tmp, "var/lib/cloud/instance"));
    assert.equal(doe(), 1, "lukt uitzetten niet, dan blijft alles staan"); assert.ok(fs.existsSync(path.join(inst, "part-001")));
    fs.mkdirSync(path.dirname(uit), { recursive: true }); assert.equal(doe(), 0); assert.ok(fs.existsSync(uit)); assert.deepEqual(fs.readdirSync(path.join(tmp, "var/lib/cloud")), []);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

for (const soort of ["apart", "in het opstartscript"]) test(`maken, op slot, en na een herstart weer open (sleutel ${soort})`, { skip: als(["sh", "-c", "command -v fscrypt && command -v mkfs.ext4 && test -e /dev/loop-control"]).status !== 0 && "vraagt root en fscrypt" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schijfslot-")), img = path.join(tmp, "schijf"), mnt = path.join(tmp, "mnt"), sh = path.join(tmp, "eigen-slot"), map = path.join(mnt, "eigen");
  let sleutel = "", keer = 0;
  const bron = http.createServer((req, res) => { keer++; assert.ok(req.socket.remotePort! < 1024); res.writeHead(sleutel && req.url === "/s" ? 200 : 404).end(sleutel); });
  await new Promise<void>((r) => bron.listen(0, "127.0.0.1", r));
  const draai = (...a: string[]) => new Promise<number | null>((klaar) => {
    const [c, ...rest] = [...root, "env", `EIGEN_SLOT_MAP=${map}`, `EIGEN_SLOT_BRON=${path.join(tmp, "bron")}`, `EIGEN_SLOT_URL=${["leeg", "s"].map((x) => `http://127.0.0.1:${(bron.address() as AddressInfo).port}/${x}`).join(" ")}`, "bash", sh, ...a];
    spawn(c, rest, { stdio: "ignore" }).on("exit", klaar);
  });
  const koppel = () => assert.equal(als(["mount", "-o", "loop", img, mnt]).status, 0), los = () => assert.equal(als(["umount", mnt]).status, 0);
  try {
    fs.writeFileSync(sh, script()); fs.mkdirSync(mnt); execFileSync("truncate", ["-s", "64M", img]); execFileSync("mkfs.ext4", ["-q", img]); koppel();
    assert.equal(await draai("maak"), 1, "geen sleutel van de aanbieder: dan geen slot");
    // Bij Hetzner en OVHcloud komt het hele script terug; de regels die op een sleutel lijken maar het niet zijn tellen niet.
    sleutel = soort === "apart" ? "ab".repeat(32) : `#!/bin/bash\n# eigen-slot kort\n${script()}\necho ${"cd".repeat(32)}\n\n# eigen-slot ${"ab".repeat(32)}\n`; assert.equal(await draai("maak"), 0);
    assert.match(als(["cat", path.join(tmp, "bron")]).stdout, /\/s\n$/, "onthoudt waar hij hem vond");
    assert.equal(als(["sh", "-c", `echo zeergeheim > ${map}/brief.txt`]).status, 0); los();
    assert.ok(!fs.readFileSync(img).includes("zeergeheim") && !fs.readFileSync(img).includes("brief.txt"), "niets leesbaars op de schijf");
    // Na een herstart: eerst geeft de aanbieder nog geen antwoord, dan wel.
    koppel(); assert.notEqual(als(["cat", `${map}/brief.txt`]).status, 0); const s = sleutel; sleutel = ""; keer = 0;
    const open = draai(); while (keer < 1) await new Promise((r) => setTimeout(r, 50)); sleutel = s;
    assert.equal(await open, 0); assert.equal(als(["cat", `${map}/brief.txt`]).stdout, "zeergeheim\n");
    assert.equal(await draai(), 0, "al open: niets te doen"); los();
  } finally { als(["umount", mnt]); bron.close(); bron.closeAllConnections(); als(["rm", "-rf", tmp]); }
});
