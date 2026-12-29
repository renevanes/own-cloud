/** Echte verkiezingen (src/cluster/raft.ts) met je eigen opslag als scheidsrechter: hij hapert, is traag, valt weg of doet het fout. Er is nooit een tweede leider. */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { RITME } from "../src/cluster/opslagstem/stemmen.js";
import { TIJDEN } from "../src/cluster/telefoon/stem.js";
import { GEWOON, Net, Opslag, ruimOp, SNEL, Telefoon, wacht, type Server } from "./helpers/stemnet.js";

Object.assign(TIJDEN, { er: 12, reserveEr: 8, weg: 25, reserveWeg: 20, opslagWeg: 10, beter: 60 }); RITME.kijk = 12;
after(ruimOp);
/** En dan nog even, zodat ook de reserve en de opslag het weten. */
const meedoen = async (n: Net, naam: string | null, ms = 9000) => { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { const l = n.leiders()[0]; if (l && l.raft.stemtOpslag === naam && !l.raft.wisselt) { await wacht(200); return l; } } throw new Error(`${n.naam}: de opslag ${naam ?? "stemt nog"} (${n.leiders()[0]?.raft.stemtOpslag})`); };

describe("verkiezingen met je eigen opslag", { concurrency: true }, () => {
test("de reserve neemt het over met de stem van de opslag, en daarna werkt alles door", async () => {
  const n = new Net("ops-over"), o = new Opslag(n, "x", 20), een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await meedoen(n, "x");
  een.stop(); assert.equal(await n.leider(), twee); await meedoen(n, null); await n.blijft(twee, 800);
  een.start(); assert.equal(await meedoen(n, "x"), twee, "komt de oude terug, dan is hij de reserve");
  assert.equal(await twee.raft.transferTo("a", 3000), true); assert.equal(await n.leider(), een); await meedoen(n, "x");
  const rust = o.geschreven; await wacht(1500); assert.equal(o.geschreven, rust, "in rust wordt er niets geschreven");
});

test("valt de opslag of de reserve weg, dan gaat de cloud door; en zonder opslag neemt niemand het over", async () => {
  const n = new Net("ops-weg"), o = new Opslag(n, "x", 10), een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await meedoen(n, "x");
  o.weg = true; await n.blijft(een, 1500); await meedoen(n, null); twee.stop(); await n.blijft(een, 1000);
  twee.start(); await wacht(300); een.stop(); await wacht(GEWOON.electionMax * 2); assert.equal(n.leiders().length, 0); een.start(); assert.equal(await n.leider(), een);
  o.weg = false; await meedoen(n, "x"); twee.stop(); await meedoen(n, null); await n.blijft(een, 800);
});

test("raken de servers elkaar kwijt terwijl allebei de opslag bereiken, dan blijft het bij één leider", async () => {
  const n = new Net("ops-knip"), o = new Opslag(n, "x", 15), een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await meedoen(n, "x");
  een.afgesneden.add("b"); twee.afgesneden.add("a"); await n.blijft(een, 4000); een.afgesneden.clear(); twee.afgesneden.clear(); assert.equal(await meedoen(n, "x"), een);
  // Nu raakt juist de leider alles kwijt: dan houdt hij op, en neemt de reserve het over.
  een.afgesneden.add("b"); twee.afgesneden.add("a"); o.afgesneden.add("a"); for (const tot = Date.now() + 5000; !twee.schrijft(); await wacht(5)) { assert.ok(n.leiders().length < 2); assert.ok(Date.now() < tot, "de reserve neemt het over"); }
  een.afgesneden.clear(); twee.afgesneden.clear(); o.afgesneden.clear(); await meedoen(n, "x"); assert.equal(n.leiders()[0], twee);
});

test("de opslag bij de reserve doet niet mee; wisselt de leiding, dan wisselt de opslag mee", async () => {
  const n = new Net("ops-plek"); new Opslag(n, "bij-a", 5, "a"); new Opslag(n, "bij-b", 5, "b"); const een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await meedoen(n, "bij-a");
  assert.equal(await een.raft.transferTo("b", 3000), true); assert.equal(await meedoen(n, "bij-b"), twee);
});

test("een opslag die het fout doet telt nooit mee, en een bestand dat verdwijnt terwijl hij meetelt maakt niets stuk", async () => {
  const n = new Net("ops-fout"), o = new Opslag(n, "x", 5); o.foutief = true; const een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await wacht(1500); assert.equal(een.raft.stemtOpslag, null); een.stop(); twee.stop();
  const m = new Net("ops-kwijt"), p = new Opslag(m, "x", 5), drie = await m.erbij("a"); await m.erbij("b"); await m.leider(); await meedoen(m, "x"); p.vergeet("stem.enc"); await m.blijft(drie, 800); await meedoen(m, null); await meedoen(m, "x"); await m.blijft(drie, 500);
});

test("nooit twee leiders, ook niet met opslag die hapert", { timeout: 90_000 }, async () => {
  const duur = Number(process.env.PROEF_MS ?? 9000), begin = Number(process.env.PROEF_ZAAD ?? Date.now() % 1e6); let mee = 0, over = 0;
  await Promise.all([0, 1, 2, 3].map(async (k) => {
    let z = begin + k * 7919, nr = 1; const kans = () => ((z = (z * 48271) % 2147483647) / 2147483647), kies = <X>(l: X[]) => l[Math.floor(kans() * l.length)];
    const n = new Net(`ops-proef-${k}`, SNEL), gedaan: string[] = []; new Opslag(n, "x", 12); if (k % 2) new Opslag(n, "y", 25); if (k === 3) new Telefoon(n, "t", 60).start(); await n.erbij("s0"); await n.erbij("s1"); await n.leider();
    let vorige: Server | undefined, rust = 0;
    const doe = async () => {
      const l = n.leiders()[0], x = kans(), s = kies(n.register), o = kies(n.opslagen);
      if (x < 0.14 && l?.raft.stemtOpslag) { gedaan.push(`uit ${l.id} (leider)`); l.stop(); rust = 1500; }
      else if (x < 0.2) { if (s.aan) { gedaan.push(`uit ${s.id}`); s.stop(); } }
      else if (x < 0.4) for (const q of n.register) { if (!q.aan) { gedaan.push(`aan ${q.id}`); q.start(); } }
      else if (x < 0.46) { o.weg = !o.weg; gedaan.push(`${o.weg ? "weg" : "terug"} ${o.naam}`); }
      else if (x < 0.56) { gedaan.push(`knip ${o.naam}|${s.id}`); o.afgesneden.add(s.id); }
      else if (x < 0.64) { o.traag = kies([2, 12, 60, 140, 400]); o.kwijt = kies([0, 0, 0.1, 0.4]); gedaan.push(`${o.naam} traag ${o.traag} kwijt ${o.kwijt}`); }
      else if (x < 0.74) { const [p, q] = n.register; gedaan.push(`knip ${p.id}|${q.id}`); p.afgesneden.add(q.id); q.afgesneden.add(p.id); }
      else if (x < 0.78 && l) { const doel = n.register.find((q) => q !== l && q.kind === "data"); if (doel) { gedaan.push(`leiding ${l.id}>${doel.id}`); void l.raft.transferTo(doel.id, 800).catch(() => {}); } }
      else if (x < 0.82 && l && !l.raft.wisselt) { const der = n.register[2]; gedaan.push(der ? `-${der.id}` : "+derde"); if (der && der !== l) n.eruit(der); else if (!der) await n.erbij(`s${++nr}`, kans() < 0.5 ? "data" : "witness"); }
      else if (x < 0.83) { gedaan.push(`bestand weg ${o.naam}`); o.vergeet("stem.enc"); }
      else { for (const q of [...n.servers, ...n.telefoons, ...n.opslagen]) q.afgesneden.clear(); for (const q of n.opslagen) { q.weg = false; q.traag = 12; q.kwijt = 0; } }
    };
    // Het toeval bepaalt wat er gebeurt. Nam in die tijd nog niemand het over, dan gaat de proef door tot het wel gebeurt.
    for (const tot = Date.now() + duur; Date.now() < tot || (!(over && mee > 50) && Date.now() < tot + 20_000); ) {
      rust = 0; await doe();
      for (const even = Date.now() + rust + 60 + kans() * 700; Date.now() < even; await wacht(4)) {
        const l = n.leiders(); assert.ok(l.length < 2, `twee leiders (${l.map((s) => s.id)}), zaad ${begin}, na: ${gedaan.slice(-14).join(", ")}`);
        if (l[0]?.raft.stemtOpslag) mee++; if (l[0] && l[0] !== vorige) { if (l[0].raft.overgenomen) over++; vorige = l[0]; }
      }
    }
    for (const q of [...n.servers, ...n.telefoons, ...n.opslagen]) q.afgesneden.clear(); for (const q of n.opslagen) { q.weg = false; q.traag = 5; q.kwijt = 0; } for (const q of n.register) if (!q.aan) q.start();
    await n.leider(10_000).catch(() => { throw new Error(`geen leider meer, zaad ${begin}, na: ${gedaan.slice(-20).join(", ")}`); });
    for (const q of n.telefoons) q.stop(); for (const s of n.servers) s.stop();
  }));
  assert.ok(mee > 50 && over > 0, `de proef raakt het onderwerp: ${mee} keer de opslag erbij, ${over} keer overgenomen`);
});
});
