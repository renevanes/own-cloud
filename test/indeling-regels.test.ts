/** De regels die bij elke indeling van servers en opslag gelden, zonder echte servers. Met echte servers: indelingen.test.ts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hoeVer } from "../src/cluster/hoever.js";
import { opvolger } from "../src/cluster/opvolger.js";
import { totWaar, VASTHOUDEN } from "../src/cluster/snoeien.js";
import { opVolgorde, startOpslag } from "../src/cluster/startopslag.js";
import { neemtOver } from "../src/cluster/stemmers.js";
import { FsStore } from "../src/cluster/stores.js";
import { metBron } from "../src/stroom.js";
import { uitval, type Plek } from "../src/zekerheid/plekken.js";
// @ts-expect-error gewone JavaScript van de webapp
import { alsWeg, neemtOver as neemtOverWeb, rolZin } from "../web/shared/serverindeling.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "indeling-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let nr = 0;
const opslag = (name: string, purpose: "replica" | "backup" = "replica", erbij = {}) => new FsStore({ name, type: "fs", purpose, dir: path.join(tmp, `${nr++}-${name}`), ...erbij });
/** Een opslag die niets aanneemt: op de plek van de map staat een bestand. */
const kapot = (name: string, purpose: "replica" | "backup" = "replica") => { const s = opslag(name, purpose); fs.writeFileSync(s.config.dir!, "stuk"); return s; };
const servers = (data: number, beslist: number): Plek[] => [...Array(data).fill("reserve"), ...Array(beslist).fill("getuige")].map((soort, i) => ({ soort: i ? soort : "hoofd", stad: `s${i}`, land: "NL", cloud: "x", naam: "x", werkt: true }));

test("wat het scherm belooft bij uitval klopt met de regels van de leiding, bij elke indeling", () => {
  for (let data = 1; data <= 5; data++) for (let beslist = 0; beslist <= 3; beslist++) {
    const p = servers(data, beslist), naam = `${data} + ${beslist}`, over = neemtOver(p.map((x) => ({ kind: x.soort === "getuige" ? "witness" : "data" })));
    assert.equal(neemtOverWeb(data, beslist), over, naam);
    // Valt er één ander weg, dan werkt de cloud altijd door; de hoofdserver alleen als een ander het kan overnemen.
    for (const x of p.slice(1)) assert.equal(uitval(p, (y) => y === x), "door", `${naam}: ${x.soort} weg`);
    assert.equal(uitval(p, (x) => x.soort === "hoofd"), over ? "door" : data > 1 ? "stil" : "weg", `${naam}: hoofd weg`);
    assert.match(alsWeg("hoofd", data, beslist), over ? /neemt een reserve het/ : /ligt je cloud stil/, naam);
    if (data > 1) assert.match(rolZin("data", false, data, beslist), over ? /neemt het over/ : /niet vanzelf over/, naam);
    if (beslist) assert.match(rolZin("witness", false, data, beslist), data > 1 ? /beslist mee/ : /doet pas iets/, naam);
    // "Ook daarna kan een ander het overnemen" alleen als dat bij elke tweede die wegvalt zo is.
    for (const soort of ["reserve", "getuige"]) {
      const eerste = p.findLast((x) => x.soort === soort); if (!eerste) continue;
      assert.equal(/Ook daarna/.test(alsWeg(soort, data, beslist)), uitval(p, (x) => x === eerste || x.soort === "hoofd") === "door", `${naam}: na ${soort}`);
    }
  }
});

test("een nieuwe server start via een opslag die het nu doet, ook als dat alleen de back-up is", async () => {
  const stuk = kapot("a"), back = opslag("b", "backup"), goed = opslag("c"), eigen = opslag("d", "replica", { eigen: "Thuis" });
  assert.deepEqual(opVolgorde([eigen, back, stuk, goed]).map((s) => s.name), ["a", "c", "b", "d"]);
  assert.deepEqual(opVolgorde([eigen, back, stuk, goed], (n) => n === "a").map((s) => s.name), ["c", "b", "d", "a"]);
  assert.equal((await startOpslag([stuk, back, goed], "n-1")).name, "c", "ook als nog niet bekend is dat de eerste stuk is");
  assert.equal((await startOpslag([stuk, back], "n-1")).name, "b");
  await assert.rejects(startOpslag([stuk], "n-1"), /Geen van je opslagplaatsen/); await assert.rejects(startOpslag([], "n-1"), /Geen opslag/);
});

test("een opslag die stuk is houdt het starten niet tegen, en zegt nooit dat hij leeg is", async () => {
  const s = kapot("x");
  await assert.rejects(s.list("")); await assert.rejects(s.getBuffer("a")); await assert.rejects(s.put("a", Buffer.from("b")));
});

test("weigert een opslag meteen, dan stopt een bestand dat net weg is niet het hele programma", async () => {
  const f = path.join(tmp, "snap"); let los = 0; const tel = () => { los++; };
  process.on("uncaughtException", tel);
  try {
    for (let i = 0; i < 20; i++) { fs.writeFileSync(f, "x"); const bron = fs.createReadStream(f); const weg = assert.rejects(kapot("y").put("a", bron)); fs.rmSync(f); await weg; assert.ok(bron.destroyed); }
    await new Promise((r) => setTimeout(r, 50)); assert.equal(los, 0);
  } finally { process.off("uncaughtException", tel); }
  fs.writeFileSync(f, "hele inhoud"); const goed = opslag("z"); await goed.put("a", fs.createReadStream(f)); assert.equal(String(await goed.getBuffer("a")), "hele inhoud");
  assert.equal(await metBron(Buffer.from("a"), async () => 5), 5);
});

test("oude wijzigingen blijven staan voor wie bijna bij is, maar niet eindeloos voor een opslag of server die stil ligt", () => {
  assert.equal(totWaar([90, 100], 100), 90); assert.equal(totWaar([], 100), Infinity);
  assert.equal(totWaar([0, 500_000], 500_000), 500_000 - VASTHOUDEN);
});

test("wie neemt het over: een server die antwoordt en het meest bij is", () => {
  const nu = Date.now(), peers = new Map([["b", { lastContact: nu - 60_000, ackSeq: 100 }], ["c", { lastContact: nu, ackSeq: 80 }], ["d", { lastContact: nu, ackSeq: 100 }]]);
  const svc = (...ids: string[]): any => ({ self: { id: "a" }, raft: { peers }, nodes: () => ids.map((id) => ({ id })) });
  assert.equal(opvolger(svc("a", "b", "c", "d"), { nu })?.id, "d"); assert.equal(opvolger(svc("a", "b", "c"), { nu })?.id, "c");
  assert.equal(opvolger(svc("a", "b"), { nu })?.id, "b"); assert.equal(opvolger(svc("a", "b"), { nu, alleenLevend: true }), undefined); assert.equal(opvolger(svc("a"), { nu }), undefined);
});

test("bij het overnemen wacht de nieuwe leider niet op een opslag die zwijgt; antwoordt die later, dan telt hij weer mee", async () => {
  const snel = opslag("snel"), traag = opslag("traag"), stuk = kapot("stuk"), snap = (seq: number) => `db/snapshots/${String(seq).padStart(12, "0")}-1-${Date.now()}.snap`;
  await snel.put(snap(7), Buffer.from("x")); await traag.put(snap(9), Buffer.from("x"));
  let door = () => {}; const wacht = new Promise<void>((r) => { door = r; }), lijst = traag.list.bind(traag); traag.list = async (...a) => { await wacht; return lijst(...a); };
  const meldingen: string[] = [], svc: any = {
    stores: [traag, snel, stuk], storeProgress: new Map(), storeFout: new Map(), lastSnapshotAt: 0, lastSnapshotSeq: 0, raft: { isLeader: () => true },
    pauseStore: (n: string) => svc.storeFout.set(n, "stil"), event: (_k: string, m: string) => meldingen.push(m),
  };
  const t0 = Date.now(); assert.equal(await hoeVer(svc, 20, 200), false); assert.ok(Date.now() - t0 < 2000);
  assert.equal(svc.storeProgress.get("snel"), 7); assert.equal(svc.storeProgress.get("traag"), 0); assert.equal(svc.storeProgress.get("stuk"), 0);
  assert.equal(svc.lastSnapshotSeq, 7); assert.equal(meldingen.length, 1); assert.match(meldingen[0], /stuk onbereikbaar/);
  door(); for (let i = 0; i < 100 && !svc.storeProgress.get("traag"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(svc.storeProgress.get("traag"), 9); assert.ok(!svc.storeFout.has("traag"));
  svc.stores = [opslag("leeg")]; assert.equal(await hoeVer(svc, 20, 200), true, "nergens een back-up: dan nu een maken");
});
