/** Zoeken, "grootste dingen", een klant openen en exporteren lezen alleen de berichten die ze tonen, niet elke keer alle mail (dat zette een grote cloud stil). */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zoeken-uit-index-"));
process.env.DATA_DIR = tmp;
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const app = await buildApp();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const gelezen = () => Number(fs.readFileSync("/proc/self/io", "utf8").match(/rchar: (\d+)/)![1]);
test("zoeken, de grootste dingen en een klant lezen niet alle mail", { skip: !fs.existsSync("/proc/self/io") }, async () => {
  const zet = db.prepare("INSERT INTO messages (message_id,folder,labels,from_addr,from_name,to_addrs,cc_addrs,subject,snippet,body_text,body_html,date,size,user_id) VALUES (?,?,'[]',?,'Jan',?,'[]',?,'begin','offerte',?,?,?,1)"), html = "x".repeat(200_000), nu = Date.now();
  db.transaction(() => { for (let i = 0; i < 300; i++) zet.run(`m${i}`, ["archive", "sent", "trash"][i % 3], i % 2 ? "jan@bos.nl" : "piet@els.nl", '[{"address":"info@bos.nl"}]', `Bericht ${i}`, html, nu - i * 1000, 1_000_000 + i); })();
  db.pragma("wal_checkpoint(TRUNCATE)"); // 60 MB aan mail
  setPassword("long-test-password"); const auth = { authorization: `Bearer ${createToken()}` };
  const doe = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => { const r = await app.inject({ method, url, headers: auth, payload }); assert.equal(r.statusCode, 200, `${url}: ${r.body}`); return r.json(); };
  const licht = async (url: string) => { const voor = gelezen(), r = await doe("GET", url), mb = (gelezen() - voor) / 1e6; assert.ok(mb < 15, `${url} las ${mb.toFixed(0)} MB`); return r; };

  await doe("GET", "/api/zoeken?q=warmdraaien");
  const mail = (await licht("/api/zoeken?q=offerte&soort=mail&aantal=5&vanaf=5")).groepen[0];
  assert.equal(mail.totaal, 200); assert.deepEqual(mail.items.map((m: { titel: string }) => m.titel), [7, 9, 10, 12, 13].map((n) => `Bericht ${n}`));
  const groot = (await licht("/api/opslag/groot")).items;
  assert.equal(groot.length, 30); assert.deepEqual([groot[0].naam, groot[0].bytes, groot[0].van], ["Bericht 298", 1_000_298, "Jan"]);
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const { id } = await doe("POST", "/api/klanten", { naam: "Bos", adressen: ["@bos.nl"] }), klant = await licht(`/api/klanten/${id}`);
  assert.equal(klant.mails, 150); // 50 van Bos in het archief en 100 aan Bos; de prullenbak telt niet mee
  assert.equal(klant.tijdlijn.length, 20);
});
