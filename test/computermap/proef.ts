/**
 * Bestanden als gewone map op je computer: doet wat mensen met een map doen en kijkt daarna in de cloud of alles klopt.
 * Gebruik: PROEF_DIR=<map van server.ts> npx tsx --test test/computermap/proef.ts, met de gekoppelde map in PROEF_MAP.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as wacht } from "node:timers/promises";

const map = process.env.PROEF_MAP!, dir = process.env.PROEF_DIR!, windows = process.platform === "win32", mac = process.platform === "darwin";
const binnen = fs.readFileSync(path.join(dir, "klaar"), "utf8");
const inlog = `Basic ${Buffer.from(`${fs.readFileSync(path.join(dir, "naam"), "utf8")}:${fs.readFileSync(path.join(dir, "wachtwoord"), "utf8")}`).toString("base64")}`;
const hash = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
interface Rij { id: number; parent: number | null; name: string; map: number; size: number; sha256: string | null; updated: number; weg: number | null }

/** Alles wat er nu in de cloud staat, op pad. */
async function cloud(): Promise<Map<string, Rij>> {
  const rijen = await (await fetch(`${binnen}/__test/bestanden`)).json() as Rij[], op = new Map(rijen.map((r) => [r.id, r]));
  const pad = (r: Rij): string => (r.parent ? `${pad(op.get(r.parent)!)}/` : "") + r.name;
  return new Map(rijen.filter((r) => !r.weg).map((r) => [pad(r), r]));
}
/** Een computer schrijft soms even later weg; daarom proberen we het tot het klopt, of tot de tijd om is. */
async function straks<T>(wat: string, doe: () => T | Promise<T>, seconden = 90): Promise<T> {
  for (const eind = Date.now() + seconden * 1000; ;) {
    try { return await doe(); } catch (e) { if (Date.now() > eind) throw new Error(`${wat}: ${(e as Error).message}`, { cause: e }); await wacht(500); }
  }
}
const inCloud = (pad: string, inhoud: Buffer | string) => straks(pad, async () => {
  const r = (await cloud()).get(pad.normalize("NFC")); assert.ok(r, "staat niet in de cloud"); assert.equal(r.sha256, hash(inhoud)); return r;
});
const dav = (method: string, pad: string, body?: string) => fetch(`${binnen}/dav/files/${pad.split("/").map(encodeURIComponent).join("/")}`, { method, headers: { authorization: inlog }, body });
const hier = (...delen: string[]) => path.join(map, ...delen);
const NAMEN = ["gewoon.txt", "met spaties en (haakjes).txt", "één café Zoë.txt", "100% & meer #1 +2.txt", "it's 'mijn' bestand;ok.txt", "日本 🙂.txt", `${"lange naam ".repeat(12)}.txt`];

test("bewaren en openen, ook met bijzondere namen", async () => {
  fs.mkdirSync(hier("Werk"));
  for (const naam of NAMEN) fs.writeFileSync(hier("Werk", naam), `inhoud van ${naam}`);
  for (const naam of NAMEN) { await inCloud(`Werk/${naam}`, `inhoud van ${naam}`); assert.equal(fs.readFileSync(hier("Werk", naam), "utf8"), `inhoud van ${naam}`); }
  assert.deepEqual(fs.readdirSync(hier("Werk")).map((n) => n.normalize("NFC")).sort(), [...NAMEN].sort());
  fs.writeFileSync(hier("Werk", "leeg.txt"), ""); await inCloud("Werk/leeg.txt", ""); assert.equal(fs.statSync(hier("Werk", "leeg.txt")).size, 0);
});

test("een groot bestand komt heel over, heen en terug", async () => {
  const groot = crypto.randomBytes(40 * 1024 ** 2);
  fs.writeFileSync(hier("groot.bin"), groot); await inCloud("groot.bin", groot);
  assert.equal(hash(fs.readFileSync(hier("groot.bin"))), hash(groot));
});

test("een map met veel bestanden kopiëren zoals de computer dat doet, met behoud van datum", async () => {
  const bron = fs.mkdtempSync(path.join(os.tmpdir(), "bron-")), datum = new Date("2021-03-04T05:06:08Z"), inhoud = new Map<string, Buffer>();
  for (let i = 0; i < 150; i++) {
    const deel = path.join(`jaar ${2019 + (i % 3)}`, `map ${i % 5}`), b = crypto.randomBytes(200 + i * 37); fs.mkdirSync(path.join(bron, deel), { recursive: true });
    fs.writeFileSync(path.join(bron, deel, `bestand ${i}.dat`), b); fs.utimesSync(path.join(bron, deel, `bestand ${i}.dat`), datum, datum);
    inhoud.set(`Kopie/${deel.replaceAll("\\", "/")}/bestand ${i}.dat`, b);
  }
  if (windows) execFileSync("powershell", ["-NoProfile", "-Command", `Copy-Item -Recurse -LiteralPath '${bron}' -Destination '${hier("Kopie")}' -ErrorAction Stop`], { stdio: "inherit" });
  else execFileSync(mac ? "ditto" : "cp", mac ? [bron, hier("Kopie")] : ["-Rp", bron, hier("Kopie")], { stdio: "inherit" });
  for (const [pad, b] of inhoud) await inCloud(pad, b);
  // Een Mac vertelt een netwerkmap nooit de oude datum van een bestand (er komt geen PROPPATCH), dus daar valt niets te bewaren.
  const nu = await cloud(), fout = [...inhoud.keys()].filter((p) => !mac && Math.abs(nu.get(p)!.updated - datum.getTime()) > 2000);
  assert.equal(fout.length, 0, `${fout.length} van ${inhoud.size} bestanden hebben een andere datum gekregen, zoals ${fout[0]}: ${new Date(nu.get(fout[0])?.updated ?? 0).toISOString()}`);
  fs.rmSync(bron, { recursive: true });
});

test("bewaren zoals Word en Voorvertoning: een nieuw bestand schuift over het oude, dat zijn nummer houdt", async () => {
  fs.writeFileSync(hier("verslag.docx"), "eerste"); const eerst = await inCloud("verslag.docx", "eerste");
  fs.writeFileSync(hier("~WRD0001.tmp"), "tweede versie"); await inCloud("~WRD0001.tmp", "tweede versie");
  fs.renameSync(hier("~WRD0001.tmp"), hier("verslag.docx"));
  const later = await inCloud("verslag.docx", "tweede versie"); assert.equal(fs.readFileSync(hier("verslag.docx"), "utf8"), "tweede versie");
  assert.ok(!(await cloud()).has("~WRD0001.tmp"));
  fs.appendFileSync(hier("verslag.docx"), " met meer"); await inCloud("verslag.docx", "tweede versie met meer");
  assert.equal(later.id, eerst.id, "delen en links horen bij het nummer van het bestand");
});

test("hernoemen, verplaatsen en weggooien", async () => {
  fs.renameSync(hier("Werk"), hier("Werk oud")); await inCloud("Werk oud/gewoon.txt", "inhoud van gewoon.txt");
  fs.mkdirSync(hier("Archief")); fs.renameSync(hier("Werk oud", "gewoon.txt"), hier("Archief", "Gewoon.txt")); await inCloud("Archief/Gewoon.txt", "inhoud van gewoon.txt");
  assert.ok(!(await cloud()).has("Werk oud/gewoon.txt"));
  fs.unlinkSync(hier("groot.bin")); await straks("weggooien", async () => assert.ok(!(await cloud()).has("groot.bin")));
  fs.rmSync(hier("Kopie"), { recursive: true }); await straks("map weggooien", async () => assert.ok(![...(await cloud()).keys()].some((p) => p.startsWith("Kopie"))));
  const alles = await (await fetch(`${binnen}/__test/bestanden`)).json() as Rij[];
  assert.ok(alles.some((r) => r.name === "groot.bin" && r.weg), "weggegooid op de computer hoort in de prullenbak te staan");
});

test("wat je in de app doet, zie je op de computer, en andersom gaat er niets over elkaar heen", async () => {
  assert.equal((await dav("PUT", "van de telefoon.txt", "hallo")).status, 201);
  await straks("nieuw bestand", () => assert.equal(fs.readFileSync(hier("van de telefoon.txt"), "utf8"), "hallo"), 150);
  assert.equal((await dav("PUT", "van de telefoon.txt", "hallo, aangepast")).status, 204);
  await straks("aangepast bestand", () => assert.equal(fs.readFileSync(hier("van de telefoon.txt"), "utf8"), "hallo, aangepast"), 150);
  assert.equal((await dav("DELETE", "van de telefoon.txt")).status, 204);
  await straks("weggegooid bestand", () => assert.ok(!fs.readdirSync(map).includes("van de telefoon.txt")), 150);
});

test("hulpbestanden van de computer komen niet in de cloud", async () => {
  const rommel = [...(await cloud()).keys()].filter((p) => /(^|\/)(\._|\.DS_Store|desktop\.ini|Thumbs\.db)/i.test(p)); assert.deepEqual(rommel, []);
});
