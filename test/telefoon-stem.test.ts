/**
 * Een telefoon die meestemt in plaats van een scheidsrechter (src/cluster/telefoon): eerst de regels, dan echte verkiezingen met een telefoon die
 * slaapt, uitgaat en zijn verbinding verliest. Er mag nooit een tweede leider zijn, en zonder telefoon werkt de cloud gewoon door.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Member } from "../src/cluster/config.js";
import { stemmers } from "../src/cluster/stemmers.js";
import { Lijnen } from "../src/cluster/telefoon/lijn.js";
import { TelefoonStem, TIJDEN } from "../src/cluster/telefoon/stem.js";
import { GEWOON, Net, ruimOp, SNEL, Telefoon, wacht, type Server } from "./helpers/stemnet.js";

const lid = (id: string, kind: "data" | "witness" = "data", telefoon = false): Member => ({ id, kind, clusterUrl: `http://${id}`, voter: !telefoon, ...(telefoon ? { telefoon } : {}) });
const a = lid("a"), b = lid("b"), c = lid("c"), w = lid("w", "witness"), t = lid("t", "witness", true), u = lid("u", "witness", true);
const stemt = (l: Member[], tel: string | null) => stemmers(l, "a", null, tel).filter((m) => m.voter).map((m) => m.id);

test("een telefoon stemt alleen mee met precies een hoofdserver en een reserve", () => {
  assert.deepEqual(stemt([a, b, t, u], "t"), ["a", "b", "t"], "één telefoon tegelijk");
  assert.deepEqual(stemt([a, b, t], null), ["a"], "is hij er niet, dan beslist de leider alleen");
  assert.deepEqual(stemt([a, b, w, t], "t"), ["a", "b", "w"]); assert.deepEqual(stemt([a, b, c, t], "t"), ["a", "b", "c"]); assert.deepEqual(stemt([a, t], "t"), ["a"]);
  assert.ok(!stemmers([a, b, t], "a").some((m) => m.telefoon), "een telefoon die niet meestemt is ook geen lid");
});

test("meedoen gaat traag, weggaan snel, en er is één wisseling tegelijk", () => {
  const s = new TelefoonStem(() => ({ heartbeat: 1 })), kies = (nu: number, lijnen: [string, number][], reserve = { gehoord: nu, bij: true }) => s.kies({ nu, reserve, lijnen: lijnen.map(([id, sinds]) => ({ id, sinds })) });
  assert.equal(kies(1000, [["t", 900]]), null); assert.equal(kies(1059, [["t", 900]]), null, "de reserve moet er eerst een tijdje zijn"); assert.equal(kies(1060, [["t", 900]]), "t");
  assert.equal(kies(1100, []), "t"); assert.equal(kies(1060 + TIJDEN.weg, []), "t"); assert.equal(kies(1061 + TIJDEN.weg, [["u", 1000]]), null); assert.equal(kies(1062 + TIJDEN.weg, [["u", 1000]]), "u");
  assert.equal(kies(1300, [["u", 1000]], { gehoord: 1300 - TIJDEN.reserveWeg - 1, bij: true }), null, "zonder reserve heeft hij niets te beslissen");
  assert.equal(kies(1301, [["u", 1000]]), null); assert.equal(kies(1340, [["u", 1000]], { gehoord: 1340, bij: false }), null, "loopt de reserve achter, dan begint het opnieuw");
  assert.equal(kies(1365, [["u", 1000]]), null); assert.equal(kies(1425, [["u", 1000]]), "u");
});

test("de lijn: een vraag gaat meteen mee, het antwoord met de volgende, en een dode lijn telt niet", async () => {
  const l = new Lijnen(() => ({ heartbeat: 5 })), nooit = new AbortController().signal, append = { type: "append", term: 3, leaderId: "a", prevSeq: 9, entries: [{ geheim: 1 }], durableSeq: 7, uploadedSeq: 1, members: [a, b, t] };
  await assert.rejects(l.vraag("t", append, 50), /geen lijn/);
  const eerste = l.meld("t", [], 1000, nooit); assert.ok(l.net("t")); assert.equal(l.open().size, 1);
  const antwoord = l.vraag<Record<string, unknown>>("t", append, 300), [bericht] = await eerste;
  assert.deepEqual(bericht.m, { type: "append", term: 3, leaderId: "a", durableSeq: 7, members: [{ id: "a", voter: true }, { id: "b", voter: true }, { id: "t", voter: false }] }, "alleen wat hij nodig heeft om te stemmen");
  const tweede = l.meld("t", [{ nr: bericht.nr, uit: { term: 3, ok: true, accepted: true, lastSeq: 99, telefoons: ["x"] } }], 1000, nooit);
  assert.deepEqual(await antwoord, { term: 3, ok: true, accepted: true, granted: false, lastSeq: 0 });
  // Een nieuwe vraag van de telefoon vervangt de vorige; een antwoord dat nergens op slaat wordt geweigerd.
  const derde = l.meld("t", [], 1000, nooit); assert.deepEqual(await tweede, []);
  const raar = l.vraag("t", append, 300), nee = assert.rejects(raar, /onleesbaar/), [nog] = await derde; void l.meld("t", [{ nr: nog.nr, uit: { term: 1e15 } }], 1000, nooit); await nee;
  // Hij krijgt de vraag en zegt niets terug: dan is hij weg, tot hij weer belt.
  await assert.rejects(l.vraag("t", append, 30), /antwoordt niet/); assert.equal(l.open().size, 0);
  const op = new AbortController(), vierde = l.meld("t", [], 1000, op.signal); assert.equal(l.open().size, 1); op.abort(); assert.deepEqual(await vierde, []);
  await wacht(200); assert.equal(l.open().size, 0, "te lang niet gebeld");
  const vijfde = l.meld("t", [], 1000, nooit); l.vergeet("t"); assert.deepEqual(await vijfde, []); assert.equal(l.open().size, 0);
});

after(ruimOp);
/** Ook de reserve moet het gehoord hebben: is de telefoon sneller dan de reserve en valt de leider precies dan uit, dan weet de reserve nog niet dat hij mag overnemen. */
const meedoen = async (n: Net, id: string | null, ms = 9000) => { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { const l = n.leiders()[0]; if (l && !l.raft.wisselt && n.register.every((s) => !s.aan || s.raft.stemtTelefoon === id)) return l; } throw new Error(`${n.naam}: ${id ?? "geen telefoon"} stemt niet mee`); };

describe("echte verkiezingen met een telefoon", { concurrency: true }, () => {
test("de reserve neemt het over met de stem van de telefoon, en daarna werkt alles door", async () => {
  const n = new Net("tel-over"), een = await n.erbij("a"), twee = await n.erbij("b"), tel = new Telefoon(n, "t", 200); tel.start(); await n.leider(); await meedoen(n, "t");
  een.stop(); assert.equal(await n.leider(), twee); await meedoen(n, null); await n.blijft(twee, 1000);
  een.start(); assert.equal(await meedoen(n, "t"), twee, "komt de oude terug, dan is hij de reserve en doet de telefoon weer mee");
  assert.equal(await twee.raft.transferTo("a", 3000), true); assert.equal(await n.leider(), een, "een geplande wissel gaat ook gewoon");
});

test("gaat de telefoon weg, of juist de reserve, dan gaat de cloud door", async () => {
  const n = new Net("tel-weg"), een = await n.erbij("a"), twee = await n.erbij("b"), tel = new Telefoon(n, "t", 100); tel.start(); await n.leider(); await meedoen(n, "t");
  tel.stop(); await n.blijft(een, 3000); await meedoen(n, null); twee.stop(); await n.blijft(een, 1500);
  // Nu is de leider ook weg: zonder telefoon neemt de reserve het niet over, want hij kan niet weten of de leider nog leeft.
  twee.start(); await wacht(300); een.stop(); await wacht(GEWOON.electionMax * 2); assert.equal(n.leiders().length, 0); een.start(); assert.equal(await n.leider(), een);
  tel.start(); await meedoen(n, "t"); twee.stop(); await meedoen(n, null); await n.blijft(een, 1500);
});

test("raken de servers elkaar kwijt terwijl de telefoon beide bereikt, dan blijft het bij één leider", async () => {
  const n = new Net("tel-knip"), een = await n.erbij("a"), twee = await n.erbij("b"), tel = new Telefoon(n, "t", 60); tel.start(); await n.leider(); await meedoen(n, "t");
  const term = een.raft.term; een.afgesneden.add("b"); twee.afgesneden.add("a"); await n.blijft(een, 5000); assert.equal(een.raft.term, term);
  een.afgesneden.clear(); twee.afgesneden.clear(); assert.equal(await meedoen(n, "t"), een);
  // Zelfs als de app steeds opnieuw begint en vergeet wie hij hoorde.
  een.afgesneden.add("b"); twee.afgesneden.add("a"); for (let i = 0; i < 5; i++) { tel.stop(); tel.start(); for (const tot = Date.now() + 400; Date.now() < tot; await wacht(10)) assert.ok(n.leiders().length < 2); }
});

test("in rust wordt de telefoon bijna niet gestoord", async () => {
  // Rustiger dan de andere proeven: hoort de leider de reserve een derde van een lease niet, dan vraagt hij het terecht aan de telefoon. Met een lease van 800 ms was een
  // drukke GitHub-machine soms zo lang stil (twee keer op 30-12-2026).
  const n = new Net("tel-rust", { heartbeat: 150, lease: 3000, sticky: 3750, electionMin: 4500, electionMax: 6750, rpcTimeout: 1100 }); await n.erbij("a"); await n.erbij("b"); const tel = new Telefoon(n, "t"); tel.start(); await n.leider(); await meedoen(n, "t", 25_000); await wacht(500);
  const begin = tel.gevraagd; await wacht(4000); assert.ok(tel.gevraagd - begin <= 1, `${tel.gevraagd - begin} vragen in rust`);
});

test("nooit twee leiders, ook niet met telefoons die komen en gaan", { timeout: 60_000 }, async () => {
  Object.assign(TIJDEN, { er: 12, reserveEr: 8, weg: 25, reserveWeg: 20 });
  const duur = Number(process.env.PROEF_MS ?? 9000), begin = Number(process.env.PROEF_ZAAD ?? Date.now() % 1e6); let mee = 0, over = 0;
  await Promise.all([0, 1, 2, 3].map(async (k) => {
    let z = begin + k * 7919, nr = 1; const kans = () => ((z = (z * 48271) % 2147483647) / 2147483647), kies = <X>(l: X[]) => l[Math.floor(kans() * l.length)];
    const n = new Net(`tel-proef-${k}`, SNEL), gedaan: string[] = []; await n.erbij("s0"); await n.erbij("s1"); for (const id of ["t", "u"]) new Telefoon(n, id, 60).start(); await n.leider();
    let vorige: Server | undefined, rust = 0;
    const doe = async () => {
      const l = n.leiders()[0], x = kans(), s = kies(n.register), tel = kies(n.telefoons);
      if (x < 0.12 && l?.raft.stemtTelefoon) { gedaan.push(`uit ${l.id} (leider)`); l.stop(); rust = 1500; } // en dan even niets: komt de ander op?
      else if (x < 0.2) { if (s.aan) { gedaan.push(`uit ${s.id}`); s.stop(); } }
      else if (x < 0.4) for (const q of n.register) { if (!q.aan) { gedaan.push(`aan ${q.id}`); q.start(); } }
      else if (x < 0.5) { gedaan.push(`${tel.aan ? "uit" : "aan"} ${tel.id}`); if (tel.aan) tel.stop(); else tel.start(); }
      else if (x < 0.62) { gedaan.push(`knip ${tel.id}|${s.id}`); tel.afgesneden.add(s.id); }
      else if (x < 0.72) { const [p, q] = n.register; gedaan.push(`knip ${p.id}|${q.id}`); p.afgesneden.add(q.id); q.afgesneden.add(p.id); }
      else if (x < 0.76 && l) { const doel = n.register.find((q) => q !== l && q.kind === "data"); if (doel) { gedaan.push(`leiding ${l.id}>${doel.id}`); void l.raft.transferTo(doel.id, 800).catch(() => {}); } }
      else if (x < 0.8 && l && !l.raft.wisselt) { const der = n.register[2]; gedaan.push(der ? `-${der.id}` : "+derde"); if (der && der !== l) n.eruit(der); else if (!der) await n.erbij(`s${++nr}`, kans() < 0.5 ? "data" : "witness"); }
      else if (x < 0.95) { for (const q of [...n.servers, ...n.telefoons]) q.afgesneden.clear(); for (const q of n.telefoons) q.start(); }
    };
    // Het toeval bepaalt wat er gebeurt, en ongeveer één op de vijftig keer nam in die tijd niemand het over (29-12-2026 in de CI). Dan gaat de proef door tot het wel gebeurt.
    for (const tot = Date.now() + duur; Date.now() < tot || (!over && Date.now() < tot + 20_000); ) {
      rust = 0; await doe();
      for (const even = Date.now() + rust + 60 + kans() * 700; Date.now() < even; await wacht(4)) {
        const l = n.leiders(); assert.ok(l.length < 2, `twee leiders (${l.map((s) => s.id)}), zaad ${begin}, na: ${gedaan.slice(-14).join(", ")}`);
        if (l[0]?.raft.stemtTelefoon) mee++; if (l[0] && l[0] !== vorige) { if (l[0].raft.overgenomen) over++; vorige = l[0]; }
      }
    }
    for (const q of [...n.servers, ...n.telefoons]) q.afgesneden.clear(); for (const q of n.register) if (!q.aan) q.start(); for (const q of n.telefoons) q.start();
    await n.leider(10_000).catch(() => { throw new Error(`geen leider meer, zaad ${begin}, na: ${gedaan.slice(-20).join(", ")}`); });
    for (const q of n.telefoons) q.stop(); for (const s of n.servers) s.stop();
  }));
  assert.ok(mee > 50 && over > 0, `de proef raakt het onderwerp: ${mee} keer een telefoon erbij, ${over} keer overgenomen`);
});
});
