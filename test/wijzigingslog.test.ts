/** Wat is er nieuw: elke regel staat bij één versie, ook als een voorstel de beschrijving van een ander voorstel nog eens meebrengt (scripts/release.py). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Een kleine repository met versie 1.5 en deze wijzigingsbestanden; geeft de versie die release.py ervan maakt. */
function uitgave(log: { version: string; changes: string[] }[], bestanden: Record<string, string>, opdracht = "apply") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wijzigingslog-"));
  for (const d of ["scripts", "wijzigingen"]) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync("scripts/release.py", path.join(dir, "scripts/release.py"));
  fs.writeFileSync(path.join(dir, "VERSION"), "VERSION_NAME=1.5\nVERSION_CODE=50\n");
  fs.writeFileSync(path.join(dir, "changelog.json"), JSON.stringify(log.map((e) => ({ date: "2026-12-27", ...e }))));
  for (const [naam, tekst] of Object.entries(bestanden)) fs.writeFileSync(path.join(dir, "wijzigingen", naam), tekst);
  const bericht = path.join(dir, "bericht");
  const r = spawnSync("python3", [path.join(dir, "scripts/release.py"), opdracht, "--message-file", bericht], { encoding: "utf8" });
  const nieuw = JSON.parse(fs.readFileSync(path.join(dir, "changelog.json"), "utf8")) as { version: string; changes: string[] }[];
  const uit = { status: r.status, uitvoer: r.stdout.trim(), log: nieuw, over: fs.readdirSync(path.join(dir, "wijzigingen")), bericht: fs.existsSync(bericht) ? fs.readFileSync(bericht, "utf8") : "" };
  fs.rmSync(dir, { recursive: true, force: true });
  return uit;
}
const LOG = [{ version: "1.5", changes: ["Je Kluis heeft nu mappen.", "Zet een map op slot."] }, { version: "1.4", changes: ["Zoeken is sneller."] }];

test("wat al bij een eerdere versie staat, komt niet nog eens in de volgende", () => {
  const u = uitgave(LOG, { "1-kluis.txt": "Je Kluis heeft nu mappen.\nZet een map op slot.\n", "2-zoeken.txt": "- Zoeken is sneller.\n", "3-nieuw.txt": "Kies je aanbieder.\n" });
  assert.equal(u.uitvoer, "1.6 51");
  assert.deepEqual(u.log[0].changes, ["Kies je aanbieder."]);
  assert.deepEqual(u.log.slice(1).map((e) => e.changes), LOG.map((e) => e.changes), "de oude versies blijven zoals ze zijn");
  assert.equal(u.bericht, "Versie 1.6\n\n- Kies je aanbieder.\n");
  assert.deepEqual(u.over, [], "ook de herhaalde bestanden zijn weg");
});

test("is er alleen herhaling, dan komt de versie toch uit, met één algemene regel", () => {
  const u = uitgave(LOG, { "1-kluis.txt": "Je Kluis heeft nu mappen.\n" });
  assert.equal(u.uitvoer, "1.6 51");
  assert.deepEqual(u.log[0].changes, ["Kleine verbeteringen en reparaties."]);
  assert.deepEqual(u.over, []);
});

test("een herhaald bestand maakt niet nog eens een hoofdversie, een nieuw bestand wel", () => {
  assert.equal(uitgave(LOG, { "1-oud.txt": "!major\nZoeken is sneller.\n", "2-nieuw.txt": "Kies je aanbieder.\n" }).uitvoer, "1.6 51");
  assert.equal(uitgave(LOG, { "1-nieuw.txt": "!major\nAlles is anders.\n" }).uitvoer, "2.0 51");
});

test("zonder beschrijving geen versie; bij een voorstel zie je welke regels al uit zijn", () => {
  assert.equal(uitgave(LOG, {}).status, 2);
  const u = uitgave(LOG, { "1-kluis.txt": "Je Kluis heeft nu mappen.\nKies je aanbieder.\n" }, "check");
  assert.equal(u.status, 0);
  assert.equal(u.uitvoer, "1 wijzigingsbestand(en), 1 regel(s)\nStaat al bij een eerdere versie en telt niet mee: Je Kluis heeft nu mappen.");
  assert.equal(u.log.length, 2, "controleren verandert niets");
});
