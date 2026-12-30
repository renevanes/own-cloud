/** Hoe ver een update is (src/cluster/voortgang.ts): per server en per stap, hoelang nog, op wie hij wacht, en wat er na afloop van overblijft. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-voortgang-"));
process.env.DATA_DIR = tmp; process.env.CLUSTER_FAST = "1"; process.env.EIGEN_VERSION = "1.300";
const { db } = await import("../src/db.js");
const { eerdere, voortgang } = await import("../src/cluster/voortgang.js");
const { bijhalen, noteer } = await import("../src/cluster/updateverloop.js");
const { bijwerkStand } = await import("../src/cluster/bijwerkstand.js");
const { updateStep } = await import("../src/cluster/updates.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const MIN = 60_000, SEC = 1000, NU = 1_800_000_000_000;

function servers(wat: [string, string, string, string][] = [["hel", "witness", "hetzner", "hel1"], ["ams", "data", "scaleway", "nl-ams-1"], ["fra", "data", "upcloud", "de-fra1"]]) {
  db.exec("DELETE FROM nodes; DELETE FROM cluster_jobs; DELETE FROM settings WHERE key IN ('cluster_hoofd','node_info')"); bijhalen.achter = [];
  for (const [id, kind, provider, region] of wat) db.prepare("INSERT INTO nodes (id, kind, provider, region, status, cluster_url, created, updated) VALUES (?, ?, ?, ?, 'ready', 'http://127.0.0.1:1', 1, 1)").run(id, kind, provider, region);
}
const taak = (id: string, status: string, begon: number, tot: number, state: object, params: object = { version: "1.300" }, error: string | null = null) =>
  db.prepare("INSERT OR REPLACE INTO cluster_jobs (id, type, params, state, status, error, created, updated) VALUES (?, 'update', ?, ?, ?, ?, ?, ?)").run(id, JSON.stringify(params), JSON.stringify(state), status, error, begon, tot);
const kort = (v = voortgang(NU)!) => v.stappen.map((s) => [s.soort, s.naam, s.stand]);

test("elke stap staat er vanaf het begin, met wie aan de beurt is", () => {
  servers(); assert.equal(voortgang(NU), null);
  db.prepare("INSERT INTO settings (key, value) VALUES ('cluster_hoofd', 'fra')").run();
  taak("u", "pending", NU - 5 * SEC, NU, {});
  let v = voortgang(NU)!;
  assert.deepEqual([v.nu!.fase, v.stappen[0].stand, v.stappen.length], ["begin", "bezig", 4]);

  const s = { step: "waiting", fase: "ophalen", queue: ["ams", "fra"], current: "ams", stil: [], leidde: "fra", vanVersie: "1.299", verloop: [{ f: "ophalen", n: "hel", om: NU - 5 * MIN }, { f: "herstart", n: "hel", om: NU - 4 * MIN }, { f: "kijken", n: "hel", om: NU - 3 * MIN }, { f: "ophalen", n: "ams", om: NU - MIN }] };
  taak("u", "running", NU - 5 * MIN - 5 * SEC, NU, s); v = voortgang(NU)!;
  assert.deepEqual(kort(), [["begin", null, "klaar"], ["server", "Hetzner Helsinki", "klaar"], ["server", "Scaleway Amsterdam", "bezig"], ["wissel", "Scaleway Amsterdam", "wacht"], ["server", "UpCloud Frankfurt", "wacht"], ["terug", "UpCloud Frankfurt", "wacht"]]);
  assert.deepEqual(v.stappen.map((x) => x.rol), [null, "scheidsrechter", "reserve", null, "hoofdserver", null]);
  assert.deepEqual([v.van, v.versie, v.nu!.fase, v.nu!.naam, v.nu!.sinds, v.traag, v.stappen[1].duur], ["1.299", "1.300", "ophalen", "Scaleway Amsterdam", NU - MIN, false, 4 * MIN]);
  assert.ok(v.procent > 25 && v.procent < 60, `${v.procent}%`); assert.ok(v.nog > 3 * MIN && v.nog < 9 * MIN, `${v.nog / MIN} minuten`);
  // Even later is hij verder, en duurt het korter. Blijft hij hangen, dan loopt het percentage niet door tot de volgende stap.
  const later = voortgang(NU + MIN)!; assert.ok(later.procent > v.procent && later.nog < v.nog);
  const hangt = voortgang(NU + 60 * MIN)!; assert.ok(hangt.traag && hangt.procent < 70 && hangt.nog > 0, `${hangt.procent}%`);

  // De strook onderin krijgt hetzelfde, maar alleen de eigenaar ziet welke server en waarom.
  const b = bijwerkStand(true, NU)!, ander = bijwerkStand(false, NU)!;
  assert.deepEqual([b.procent, b.nog, b.nu!.naam, b.klaar, b.totaal], [v.procent, v.nog, "Scaleway Amsterdam", 1, 3]); assert.deepEqual([ander.procent, ander.nu, ander.servers], [v.procent, undefined, undefined]);
});

test("wat eerdere updates duurden bepaalt hoelang het nog duurt", () => {
  servers(); const s = { step: "waiting", fase: "ophalen", queue: ["fra"], current: "fra", stil: [], leidde: "fra", verloop: [{ f: "ophalen", n: "fra", om: NU }] };
  taak("u", "running", NU - 3 * MIN, NU, s); const gok = voortgang(NU)!.nog;
  taak("oud", "done", 1000, 1000 + 30 * MIN, {}); // van vóór dit scherm: alleen hoelang hij in totaal duurde
  assert.ok(voortgang(NU)!.nog > 2 * gok);
  taak("o2", "done", 2000, 2000 + 20 * MIN, { verloop: [{ f: "ophalen", n: "fra", om: 2000 + 10 * MIN }, { f: "kijken", n: "fra", om: 2000 + 18 * MIN }] });
  assert.equal(voortgang(NU)!.nog, 10 * MIN); assert.equal(voortgang(NU + 4 * MIN)!.nog, 6 * MIN);
});

test("op wie hij wacht: servers die nog niet alles hebben, en alleen zolang ze bijhalen", () => {
  servers(); taak("u", "running", NU, NU, { step: "next", queue: ["fra"], klaar: NU, bij: null, vorige: "ams", stil: [], leidde: "fra", verloop: [{ f: "bijhalen", n: "ams", om: NU }] });
  bijhalen.achter = [{ id: "ams", aantal: 1204 }, { id: "hel", aantal: null }];
  assert.deepEqual(voortgang(NU)!.achter, [{ naam: "Scaleway Amsterdam", aantal: 1204 }, { naam: "Hetzner Helsinki", aantal: null }]);
  taak("u", "running", NU, NU, { step: "waiting", fase: "ophalen", queue: ["fra"], current: "fra", stil: [], leidde: "fra", verloop: [{ f: "ophalen", n: "fra", om: NU }] }); assert.deepEqual(voortgang(NU)!.achter, []);
});

test("een update die al liep op een versie zonder deze gegevens, één server, een stille server en een extra server", () => {
  servers(); taak("u", "running", NU - 90 * MIN, NU - 80 * MIN, { step: "next", queue: ["ams", "fra"], stil: [], done: [] });
  assert.deepEqual(kort().map((x) => x[2]), ["klaar", "klaar", "bezig", "wacht", "wacht"]); assert.ok(voortgang(NU)!.traag); assert.equal(voortgang(NU)!.stappen[1].duur, null);
  taak("u", "running", NU, NU, { step: "next", queue: ["fra"], stil: ["ams"], leidde: "fra" });
  assert.deepEqual(kort().at(-1), ["server", "Scaleway Amsterdam", "stil"]); assert.ok(!kort().some((x) => x[0] === "wissel")); assert.equal(voortgang(NU)!.reserve, false);
  servers([["fra", "data", "upcloud", "de-fra1"]]); taak("u", "running", NU, NU, { step: "waiting", fase: "ophalen", queue: ["fra"], current: "fra", stil: [], leidde: "fra", verloop: [{ f: "ophalen", n: "fra", om: NU }] });
  assert.deepEqual(kort(), [["begin", null, "klaar"], ["server", "UpCloud Frankfurt", "bezig"]]); assert.equal(voortgang(NU)!.stappen[1].rol, "hoofdserver");
  servers([["fra", "data", "upcloud", "de-fra1"], ["par", "data", "scaleway", "fr-par-1"]]);
  taak("u", "running", NU, NU, { step: "next", queue: ["fra"], stil: [], leidde: "fra", extra: { van: "fra", id: "par", taken: [], sinds: 1 }, proef: { van: "fra", naar: "par", minuten: 60, keer: 0, sinds: NU - MIN, tot: NU + 59 * MIN }, verloop: [{ f: "extra", om: NU - 9 * MIN }, { f: "kijken", n: "par", om: NU - 3 * MIN }, { f: "wissel", n: "par", om: NU - 2 * MIN }, { f: "proef", n: "par", om: NU - MIN }] });
  assert.deepEqual(kort().map((x) => x[0] + ":" + x[2]), ["begin:klaar", "extra:klaar", "server:klaar", "wissel:klaar", "proef:bezig", "server:wacht", "terug:wacht"]);
  const v = voortgang(NU)!; assert.deepEqual([v.nu!.tot, v.traag, v.stappen[2].rol], [NU + 59 * MIN, false, "tijdelijk"]); assert.ok(v.nog > 59 * MIN); assert.equal(bijwerkStand(true, NU), null);
});

test("noteren: alleen als er iets nieuws begint, en na afloop is te zien waar de tijd in ging", () => {
  let s: Record<string, any> = noteer({ step: "waiting", fase: "ophalen", current: "hel" }, undefined, 100); assert.deepEqual(s.verloop, [{ f: "ophalen", n: "hel", om: 100 }]);
  assert.equal(noteer(s, undefined, 200), s); s = noteer({ ...s, fase: "herstart" }, undefined, 300); s = noteer({ ...s, step: "next", klaar: 1, vorige: "hel" }, undefined, 400);
  assert.deepEqual(s.verloop.map((x: any) => x.f), ["ophalen", "herstart", "bijhalen"]); assert.equal(noteer({ step: "next", queue: ["ams"], verloop: s.verloop }).verloop.length, 3, "een tussenmoment telt niet");
  servers();
  taak("a", "done", NU, NU + 9 * MIN, { vanVersie: "1.298", verloop: [{ f: "ophalen", n: "hel", om: NU + MIN }, { f: "herstart", n: "hel", om: NU + 2 * MIN }, { f: "ophalen", n: "hel", om: NU + 3 * MIN }, { f: "wissel", n: "ams", om: NU + 5 * MIN }, { f: "ophalen", n: "weg-1", om: NU + 6 * MIN }] }, { version: "1.299" });
  taak("b", "failed", NU + 60 * MIN, NU + 62 * MIN, {}, { version: "1.300" }, "ams: downloaden mislukt");
  const [b, a] = eerdere();
  assert.deepEqual([b.ok, b.fout, b.duur, b.stappen], [false, "ams: downloaden mislukt", 2 * MIN, []]);
  assert.deepEqual([a.ok, a.van, a.versie, a.duur], [true, "1.298", "1.299", 9 * MIN]);
  assert.deepEqual(a.stappen, [{ soort: "begin", naam: null, duur: MIN, delen: [{ fase: "begin", duur: MIN }] }, { soort: "server", naam: "Hetzner Helsinki", server: "hel", duur: 4 * MIN, delen: [{ fase: "ophalen", duur: 3 * MIN }, { fase: "herstart", duur: MIN }] }, { soort: "wissel", naam: "Scaleway Amsterdam", duur: MIN, delen: [{ fase: "wissel", duur: MIN }] }, { soort: "server", naam: "weg-1", server: "weg-1", duur: 3 * MIN, delen: [{ fase: "ophalen", duur: 3 * MIN }] }]);
  // Of een server de vorige versie terugzette: bijgehouden, uit de melding van een oudere update, of niet bekend.
  assert.deepEqual([b.teruggezet, a.teruggezet], [null, false]);
  for (const [stand, melding, wat] of [[{ teruggezet: true }, "duurde te lang", true], [{ teruggezet: false }, "ams: downloaden mislukt", false], [{}, "ams: kwam niet gezond op; vorige versie teruggezet", true]] as const) { taak("b", "failed", NU + 60 * MIN, NU + 62 * MIN, stand, { version: "1.300" }, melding); assert.equal(eerdere()[0].teruggezet, wat); }
  taak("b", "failed", NU + 60 * MIN, NU + 62 * MIN, {}, { version: "1.300" }, "ams: downloaden mislukt");
  assert.deepEqual(eerdere(NU + MIN).map((x) => x.id), ["a"]); assert.deepEqual(eerdere(undefined, 1).map((x) => x.id), ["b"]);
});

test("de update zelf houdt bij wat een server doet: ophalen, opnieuw starten, gegevens terughalen", async () => {
  servers(); let bezig: string | null = null, contact = Date.now();
  const server = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); if (req.url === "/cluster/health" && bezig) return res.end(JSON.stringify({ bezig })); res.statusCode = 503; res.end("{}"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); after(() => server.close());
  db.prepare("UPDATE nodes SET cluster_url = ? WHERE id = 'ams'").run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const svc: any = { db, cfg: { providers: {} }, stores: [], keys: { cluster: Buffer.alloc(32) }, self: { id: "fra" }, getSetting: () => undefined, setSettingRaw: () => {}, policy: () => ({ minDataNodes: 2 }), nodes: (w = "1") => db.prepare(`SELECT * FROM nodes WHERE ${w}`).all(), event: () => {}, raft: { isLeader: () => true, peers: new Map([["ams", { get lastContact() { return contact; }, ackSeq: 1e9 }]]) } };
  const p = { version: "99.1", image: "x@99" }, s: any = noteer({ step: "waiting", fase: "ophalen", queue: ["ams", "fra"], current: "ams", started: Date.now(), stil: [] });
  assert.equal(await updateStep(svc, p, s), undefined, "één gemist antwoord verandert niets");
  contact = Date.now() - 6 * SEC; const na = (await updateStep(svc, p, s))!.state!; assert.deepEqual([na.fase, na.verloop.map((x: any) => x.f)], ["herstart", ["ophalen", "herstart"]]);
  assert.equal(await updateStep(svc, p, na), undefined);
  bezig = "herstel"; na.verloop.at(-1).om -= 30 * SEC; const terug = (await updateStep(svc, p, na))!.state!; assert.equal(terug.verloop.at(-1).f, "terughalen");
});
