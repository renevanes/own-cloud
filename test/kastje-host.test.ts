/**
 * Het deel van een kastje dat buiten de container draait (kastje/host/kastje.py), met nagebootste opdrachten en een nagebootste Docker: ophalen en starten,
 * het certificaat met zijn controlecode, een schijf erbij en eruit getrokken, en een cloud die iets vraagt wat niet mag.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { freePort, waitFor } from "./helpers/cluster.js";
import { APP, CADDY, KAN, kastje, SCHIJF } from "./helpers/kastjehost.js";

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

test("ging de stroom eraf net na het maken, dan komt er een nieuw certificaat in plaats van een kastje dat niemand meer kan bereiken", { skip: !KAN }, async () => {
  const k = kastje(); fs.mkdirSync(k.p("web"), { recursive: true }); for (const n of ["kastje.crt", "kastje.key"]) fs.writeFileSync(k.p("web", n), "");
  k.start(); await waitFor("klaar", () => fs.existsSync(k.p("brug", "stand.json")), 20_000, 100);
  assert.equal(new crypto.X509Certificate(k.lees("web", "kastje.crt")).checkPrivateKey(crypto.createPrivateKey(k.lees("web", "kastje.key"))), true); await k.stop();
});

test("gaat de voordeur niet open, dan staat dat op het scherm en de reden in het logboek", { skip: !KAN }, async () => {
  const net = http.createServer(() => {}), poort = await freePort(), k = kastje({ env: { EIGEN_VOORDEUR: String(poort), EIGEN_RONDE: "0.2" } });
  k.nep("docker", `${fs.readFileSync(k.p("bin", "docker"), "utf8").replace("#!/bin/bash\n", "").replace('case "$*" in', 'case "$*" in\n  *" logs "*) echo "listen tcp :443: bind: address already in use";;')}`);
  k.start(); await waitFor("op het scherm", () => /de voordeur start niet/.test(k.lees("scherm.txt")), 20_000, 100); assert.match(k.lees("uitvoer.txt"), /address already in use/);
  await new Promise<void>((r) => net.listen(poort, "127.0.0.1", r)); await waitFor("weer goed", () => !/de voordeur start niet/.test(k.lees("scherm.txt")), 20_000, 100); net.close(); await k.stop();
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
