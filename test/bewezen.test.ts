/** Een scheidsrechter van een oudere versie kent de clustersleutel (src/cluster/bewezen.ts; een nieuwe heeft een eigen sleutel, zie getuigesleutel.test.ts). Wie die heeft, kan op een echte server niets wijzigen, lezen of bijwerken. Een server met een oudere versie kan dat nog wel, want anders raak je tijdens een update je reserve kwijt. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { magZonder, Ouderen } from "../src/cluster/bewezen.js";
import { keysFor, type Member } from "../src/cluster/config.js";
import { bewijsKop, getBewezen, kopBewezen, openMsg, rpc, sealMsg, signGet, sleutelVanLid, verifyGet, vraagMet } from "../src/cluster/transport.js";
import { api, killAll, servers, startFirstNode, waitFor } from "./helpers/cluster.js";
import { Net, ruimOp, wacht } from "./helpers/stemnet.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "bewezen-")); test.after(() => { ruimOp(); fs.rmSync(base, { recursive: true, force: true }); });
const master = "cd".repeat(32), k = keysFor({ masterKey: master }).cluster, los = keysFor({ clusterKey: k.toString("hex") }).cluster;

test("het bewijs is alleen te maken met de hoofdsleutel, en hoort bij precies dit bericht", () => {
  const a = sealMsg(k, { type: "append" }), b = sealMsg(k, { type: "append" }), kop = bewijsKop(k, a); assert.ok(kopBewezen(k, a, kop)); assert.ok(!kopBewezen(k, b, kop));
  assert.deepEqual(bewijsKop(los, a), {}); assert.ok(!kopBewezen(k, a, {}) && !kopBewezen(k, a, { "x-eigen-bewijs": "" }) && !kopBewezen(los, a, kop) && !kopBewezen(los, a, { "x-eigen-bewijs": "" }), "zonder hoofdsleutel is niets bewezen, ook niet iets leegs");
  assert.deepEqual(openMsg(los, a), { type: "append" }, "lezen kan een scheidsrechter het wel");
  const g = signGet(k, "files/a"), zonder = signGet(los, "files/a"); assert.ok(verifyGet(k, "files/a", g) && verifyGet(k, "files/a", zonder)); assert.deepEqual([getBewezen(k, "files/a", g), getBewezen(k, "files/b", g), getBewezen(k, "files/a", zonder), getBewezen(k, "files/a", undefined)], [true, false, false, false]);
  const oud = zonder.split("."); assert.equal(oud.length, 2, "zo ziet het er in een oudere versie uit"); assert.ok(!magZonder("append") && !magZonder("vote") && !magZonder("deliverMail") && !magZonder("iets nieuws") && magZonder("join"));
});

test("tijdens een update telt een server met een oudere versie nog mee, maar alleen als hij dat op zijn eigen adres zelf zegt", async (t) => {
  let bewijs = false, gevraagd = 0; const srv = http.createServer((q, s) => { const st: Buffer[] = []; q.on("data", (d) => st.push(d)); q.on("end", () => { gevraagd++; openMsg(k, Buffer.concat(st)); const u = sealMsg(k, { role: "leader" }); s.writeHead(200, bewijs ? bewijsKop(k, u) : {}); s.end(u); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => { srv.closeAllConnections(); srv.close(); }); const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const lid = (clusterUrl: string): Member => ({ id: "n-ander", kind: "data", clusterUrl, voter: true }), o = new Ouderen(k, () => [lid(url)], 200);
  assert.deepEqual(await Promise.all([o.er(), o.er(), o.er()]), [true, true, true]); assert.equal(gevraagd, 1, "niet bij elk bericht vragen"); bewijs = true; assert.equal(await o.er(), true); await wacht(250); assert.equal(await o.er(), false, "hij is bijgewerkt");
  assert.equal(await new Ouderen(k, () => [lid("http://127.0.0.1:1")]).er(), false, "wie niet antwoordt, is geen reden om alles aan te nemen"); assert.equal((await vraagMet(k, url, { type: "status" }, 1000)).bewezen, true);
});

test("noemt een scheidsrechter een onmogelijk hoge term, dan blijft de leider gewoon leiden", async () => {
  const net = new Net("hoog"), l = await net.erbij("a"); await net.erbij("b"); const w = await net.erbij("w", "witness"); await net.leider(); await wacht(400); const term = l.raft.term;
  w.raft.handle = async () => ({ term: Number.MAX_SAFE_INTEGER, ok: false, accepted: false, granted: false, lastSeq: 0 }); await net.blijft(l, 1500); assert.equal(l.raft.term, term);
});

test("op een echte server: met alleen de clustersleutel lees, wijzig en werk je niets bij", { timeout: 180_000 }, async (t) => {
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 1 }); t.after(() => killAll(h)); const url = h.cfg.advertise.clusterUrl, echt = keysFor(h.cfg).cluster;
  // De scheidsrechter die je cloud zelf maakt, met wat er echt op zijn schijf staat.
  const w = await waitFor("de scheidsrechter", async () => { const s = Object.values(servers(h.base))[0], f = s && path.join(s.dir, "data", "cluster.json"); return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; }, 120_000);
  assert.equal(w.kind, "witness"); assert.deepEqual([w.masterKey, w.stores, w.providers, w.dns, w.appEnv], [undefined, [], {}, [], {}]); assert.deepEqual(Object.keys(w).filter((x) => /geheim|sleutel|override|initial|herkomst|oefening/i.test(x)), ["eigenSleutel"]); assert.ok(![h.cfg.masterKey!, echt.toString("hex")].some((x) => JSON.stringify(w).includes(x)), "ook de clustersleutel krijgt hij niet"); assert.equal(w.clusterKey, sleutelVanLid(echt, w.nodeId)!.toString("hex"));
  await waitFor("hij stemt mee", async () => (await rpc<{ nodes: { kind: string; status: string }[] }>(echt, url, { type: "clusterSummary" }, 3000)).nodes.some((n) => n.kind === "witness" && n.status === "ready"), 90_000);
  const van = keysFor({ clusterKey: echt.toString("hex") }).cluster, st = await rpc<{ term: number; members: Member[]; leaderId: string }>(van, url, { type: "status" }, 3000), hoog = st.term + 5;
  const bestand = path.join(h.first.dir, "data", "files", "proef"); fs.mkdirSync(path.dirname(bestand), { recursive: true }); fs.writeFileSync(bestand, "van jou alleen");
  for (const m of [
    { type: "append", term: hoog, leaderId: "n-vals", prevSeq: 0, prevTerm: 0, entries: [], needsRestore: true, durableSeq: 0, uploadedSeq: 0, members: [] }, { type: "vote", term: hoog, candidateId: "n-vals", lastSeq: 1e9, lastTerm: hoog, transfer: true },
    { type: "timeoutNow", term: st.term, leaderId: st.leaderId }, { type: "applyUpdate", id: "x", app: "ghcr.io/vals/vals:1", version: "9.9" }, { type: "persistBlobs", seq: 0, rels: ["files/x"], van: "n-vals" }, { type: "logboek", heeft: {} }, { type: "kwijt" }, { type: "backuptest", opdracht: "x", store: "y" }, { type: "deliverMail", raw: "" }, { type: "nodeInfo" },
  ]) await assert.rejects(rpc(van, url, m, 3000), /: 403/, m.type);
  const haal = (key: Buffer) => fetch(`${url}/cluster/blob?p=files/proef&t=${signGet(key, "files/proef")}`).then((r) => r.status); assert.deepEqual([await haal(van), await haal(echt)], [403, 200]);
  // Alles draait nog zoals het was, en wat hij wel mag kan ook.
  const na = await rpc<{ term: number; role: string }>(echt, url, { type: "status" }, 3000); assert.deepEqual([na.term, na.role], [st.term, "leader"]); assert.equal((await api(h.cfg.advertise.apiUrl!, "/healthz")).status, 200); assert.ok(!fs.existsSync(path.join(h.first.dir, "data", "restore-pending")));
  assert.deepEqual(await rpc(van, url, { type: "join", nodeId: "n-vals", token: crypto.randomUUID() }, 3000), { ok: false, error: "onbekende node of token" });
});
