/** De cloud stuurt alleen wat er in de DNS verandert, en geeft het niet op als er iets misgaat (src/cluster/dnsgezet.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { DnsProvider, DnsRegel } from "../src/cluster/adapters/types.js";
import { DnsGezet } from "../src/cluster/dnsgezet.js";

const DAG = 86400_000, r = (sub: string, waarde: string): DnsRegel => ({ sub, type: "A", values: [waarde], ttl: 60 });
function nep() {
  const st = { lijsten: [] as string[][], fout: null as null | ((l: DnsRegel[]) => unknown) };
  const doe = async (l: DnsRegel[]) => { st.lijsten.push(l.map((x) => `${x.sub}=${x.values}`)); const e = st.fout?.(l); if (e) throw e; };
  return { st, d: { name: "nep", setAll: doe, setRecords: (sub, type, values, ttl) => doe([{ sub, type, values, ttl }]) } as DnsProvider };
}

test("alleen wat anders is gaat weg, en één keer per dag alles", async () => {
  const g = new DnsGezet(), { st, d } = nep(), t0 = 1e12, zet = (l: DnsRegel[], nu: number, alles = false) => g.bijAanbieder(d, "a", alles, nu).setAll(l);
  await zet([r("cloud", "1"), r("mail", "1")], t0); await zet([r("mail", "1"), r("cloud", "1")], t0 + 600_000);
  await zet([r("cloud", "2"), r("mail", "1")], t0 + 2 * 600_000);
  assert.deepEqual(st.lijsten, [["cloud=1", "mail=1"], ["cloud=2"]]);
  await zet([r("cloud", "2"), r("mail", "1")], t0 + DAG); assert.deepEqual(st.lijsten.at(-1), ["mail=1"], "cloud is nog geen dag oud");
  await zet([r("cloud", "2"), r("mail", "1")], t0 + DAG, true); assert.equal(st.lijsten.at(-1)!.length, 2, "op verzoek alles");
  assert.ok(!g.magAllesWeer(t0 + DAG + 3600_000)); assert.ok(g.magAllesWeer(t0 + DAG + 7 * 3600_000));
  await g.bijAanbieder(d, "b", false, t0 + DAG).setAll([r("mail", "1")]); assert.deepEqual(st.lijsten.at(-1), ["mail=1"], "een andere koppeling weet van niets");
  const n = st.lijsten.length; g.leiderSinds(5); await zet([r("cloud", "2")], t0 + DAG); assert.equal(st.lijsten.length, n + 1, "na een wissel van hoofdserver opnieuw");
  g.leiderSinds(5); await zet([r("cloud", "2")], t0 + DAG); assert.equal(st.lijsten.length, n + 1);
});

test("gaat het mis, dan gaat het de volgende keer weer mee; één verkeerde regel houdt de rest niet tegen", async () => {
  const g = new DnsGezet(), { st, d } = nep(), zet = (...l: DnsRegel[]) => g.bijAanbieder(d, "a").setAll(l);
  st.fout = () => new Error("geen antwoord"); await assert.rejects(zet(r("cloud", "1"), r("mail", "1")));
  st.fout = null; await zet(r("cloud", "1"), r("mail", "1")); assert.equal(st.lijsten.length, 2);
  st.lijsten.length = 0; st.fout = (l) => (l.some((x) => x.sub === "fout") ? Object.assign(new Error("ongeldig"), { status: 400 }) : null);
  await assert.rejects(zet(r("cloud", "2"), r("fout", "x"), r("mail", "2")), /ongeldig/);
  assert.deepEqual(st.lijsten.slice(1), [["cloud=2"], ["fout=x"], ["mail=2"]]);
  st.lijsten.length = 0; await assert.rejects(zet(r("cloud", "2"), r("fout", "x"), r("mail", "2"))); assert.deepEqual(st.lijsten, [["fout=x"]]);
});

test("na een fout steeds iets langer wachten, en zo lang als de aanbieder vraagt", () => {
  const g = new DnsGezet(), w = (mis: number, e?: unknown) => { g.mis = mis; return g.wacht(e) / 60_000; };
  assert.deepEqual([w(1), w(2), w(3), w(20)], [1, 2, 4, 32]); assert.equal(w(1, { wachtMs: 3600_000 }), 60); assert.equal(w(1, { wachtMs: 9 * DAG }), 360);
});
