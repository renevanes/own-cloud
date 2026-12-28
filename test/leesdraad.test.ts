/** Zwaar lezen naast de cloud (src/leesdraad.ts), en de database warm houden (src/warm.ts). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "leesdraad-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "groot.test" });
const { db } = await import("../src/db.js");
const { ernaast, grenzen } = await import("../src/leesdraad.js");
const { isWarm, houdWarm, leesDoor, maat } = await import("../src/warm.js");
const { nogKoud } = await import("../src/cluster/updates.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
/** Een vraag die lang genoeg rekent om te merken of de rest doorloopt. */
const LANG = "WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < ?) SELECT COUNT(*) FROM t";

test("ziet meteen wat er is opgeslagen, kent plat, en kan niets wijzigen", async () => {
  db.prepare("INSERT INTO settings (key, value) VALUES ('proef', 'Ideeën')").run();
  assert.deepEqual(await ernaast("SELECT value FROM settings WHERE instr(plat(value), ?)").get("ideeen"), { value: "Ideeën" });
  db.prepare("UPDATE settings SET value = 'Anders' WHERE key = 'proef'").run();
  assert.deepEqual([await ernaast("SELECT value FROM settings WHERE key = ?").pluck<string>().all("proef"), await ernaast("SELECT key, value FROM settings WHERE key = ?").raw().all("proef")], [["Anders"], [["proef", "Anders"]]]);
  assert.equal(await ernaast("SELECT 1 FROM settings WHERE key = 'nee'").get(), undefined);
  await assert.rejects(ernaast("SELECT bestaatniet FROM settings").all(), /no such column/);
  await assert.rejects(ernaast("DELETE FROM settings RETURNING key").all(), (e: { code?: string }) => e.code === "SQLITE_READONLY");
});

test("de cloud loopt door terwijl er iets langs duurt, en een korte vraag wacht daar niet op", async () => {
  let beurten = 0; const tel = setInterval(() => beurten++, 5), klaar: string[] = [];
  await Promise.all([ernaast(LANG).pluck<number>().get(3_000_000).then((n) => { assert.equal(n, 3_000_000); klaar.push("lang"); }), ernaast("SELECT 1").get().then(() => klaar.push("kort"))]);
  clearInterval(tel); assert.deepEqual(klaar, ["kort", "lang"]); assert.ok(beurten > 10, `${beurten} beurten`);
});

test("duurt een vraag te lang, dan stopt hij en werkt de volgende gewoon", async () => {
  const was = grenzen.mensen; grenzen.mensen = 200;
  await assert.rejects(Promise.all([1, 2, 3].map(() => ernaast(LANG).get(40_000_000))), (e: { statusCode?: number }) => e.statusCode === 503); grenzen.mensen = was;
  assert.deepEqual(await ernaast("SELECT 1 AS een").get(), { een: 1 });
});

test("warm houden: alle indexen en kleine tabellen, geen grote, en pas daarna mag een server leiden", async () => {
  const zet = db.prepare("INSERT INTO messages (message_id, folder, labels, subject, body_text, date, user_id) VALUES (?, 'inbox', '[]', 'x', ?, ?, 1)");
  db.transaction(() => { for (let i = 0; i < 400; i++) zet.run(`m${i}`, "tekst ".repeat(4000), i); })();
  maat.tabel = 2 ** 20; const eerst = await leesDoor(), tweede = await leesDoor();
  assert.ok(eerst > 2e6 && eerst < 9e6, `${eerst} bytes`); assert.ok(tweede < eerst - 9e5, "een grote tabel doet de tweede keer niet meer mee");
  assert.equal(isWarm(), undefined, "een getuige heeft niets warm te houden");
  const svc = (warm: boolean | undefined) => ({ self: { id: "a" }, keys: { cluster: Buffer.alloc(32) }, warm }), server = { id: "a" } as never;
  assert.equal(await nogKoud(svc(false) as never, server), false, "zichzelf"); assert.equal(await nogKoud(svc(false) as never, undefined), false); assert.equal(await nogKoud(svc(false) as never, { id: "b", cluster_url: "http://127.0.0.1:1" } as never), false, "antwoordt niet: dan houdt het niets op");
  houdWarm(); assert.equal(isWarm(), false); assert.equal(isWarm(Date.now() + maat.uiterlijk + 1000), true, "lukt het niet, dan wacht niemand voor altijd");
  for (let i = 0; i < 200 && !isWarm(); i++) await new Promise((r) => setTimeout(r, 25)); assert.equal(isWarm(), true);
});
