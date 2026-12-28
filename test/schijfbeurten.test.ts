/** Grote bestanden gaan in beurten naar de schijf en weer weg: er verandert niets aan de inhoud, en wie intussen iets opslaat wacht niet. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { inBeurten, kopieerDatabase, rustigWeg } from "../src/schijfbeurten.js";

const map = fs.mkdtempSync(path.join(os.tmpdir(), "beurten-")), f = (n: string) => path.join(map, n);
after(() => fs.rmSync(map, { recursive: true, force: true }));
const MB = 1024 ** 2, som = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test("wat in beurten geschreven is klopt, en een volle schijf stopt het schrijven", async () => {
  const stuk = crypto.randomBytes(MB); let hash = crypto.createHash("sha256"), keer = 0;
  const bron = function* () { hash = crypto.createHash("sha256"); for (let i = 0; i < 100; i++) { stuk[0] = i; const c = Buffer.from(stuk); hash.update(c); yield c; } };
  await pipeline(Readable.from(bron()), inBeurten(f("a"), () => { keer++; }), fs.createWriteStream(f("a")));
  assert.equal(keer, 3); assert.equal(som(f("a")), hash.digest("hex"));
  await assert.rejects(pipeline(Readable.from(bron()), inBeurten(f("b"), () => { throw new Error("vol"); }), fs.createWriteStream(f("b"))), /vol/);
  assert.ok(fs.statSync(f("b")).size < 40 * MB);
});

test("een database kopiëren terwijl er iets bij komt: de kopie is heel", async () => {
  const db = new Database(f("bron.sqlite")); db.pragma("journal_mode = WAL"); db.exec("CREATE TABLE a (id INTEGER PRIMARY KEY, t BLOB)");
  const ins = db.prepare("INSERT INTO a (t) VALUES (randomblob(100000))"); db.transaction(() => { for (let i = 0; i < 800; i++) ins.run(); })();
  let erbij = 0; const klok = setInterval(() => { ins.run(); erbij++; }, 10);
  await kopieerDatabase(db, f("kopie.sqlite")); clearInterval(klok);
  const kopie = new Database(f("kopie.sqlite")), n = kopie.prepare("SELECT COUNT(*) FROM a").pluck().get() as number;
  assert.equal(kopie.pragma("integrity_check", { simple: true }), "ok"); assert.ok(n >= 800 && n <= 800 + erbij); assert.ok(fs.statSync(f("kopie.sqlite")).size > 70 * MB);
  kopie.close(); db.close();
});

test("weghalen: klein, groot, een map vol en iets wat er niet is", async () => {
  fs.mkdirSync(f("m/diep"), { recursive: true }); fs.writeFileSync(f("m/klein"), "x"); fs.writeFileSync(f("m/diep/groot"), Buffer.alloc(100 * MB));
  await rustigWeg(f("m")); await rustigWeg(f("a")); await rustigWeg(f("bestaat-niet"));
  assert.deepEqual([fs.existsSync(f("m")), fs.existsSync(f("a"))], [false, false]);
});
