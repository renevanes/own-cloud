import { test } from "node:test";
import assert from "node:assert/strict";
import { proefOvername } from "../src/console/overname.js";

/** Drie servers: hoofd "a", reserve "f" en een getuige. Gaat "a" uit, dan neemt "f" het na een paar keer vragen over. */
function wereld(o: { overname?: boolean; getuige?: string } = {}) {
  const w = { leider: "f", aan: true, uitSinds: 0, bij: 9, stroom: [] as boolean[], regels: [] as string[] };
  const doe = () => proefOvername({
    stand: async () => {
      if (!w.aan && w.leider === "a") { if (o.overname === false || ++w.uitSinds < 3) return null; w.leider = "f"; }
      if (w.aan) w.bij++;
      return { hoofd: w.leider, servers: [{ id: "a", kind: "data", status: "ready", bij: w.aan && w.bij > 2 }, { id: "f", kind: "data", status: "ready", bij: true }, { id: "g", kind: "witness", status: o.getuige ?? "ready", bij: true }] };
    },
    maakHoofd: async (_ip, id) => { w.leider = id; return true; },
    leeft: async () => true, power: async (aan) => { w.stroom.push(aan); w.aan = aan; w.bij = 0; },
    hoofd: { id: "a", ip: "1" }, reserve: { id: "f", ip: "2" }, log: (s) => w.regels.push(s), wachtMs: 1, maxWachtMs: 200,
  });
  return { w, doe };
}

test("overname-proef: Amsterdam uit, reserve neemt over, en alles weer terug", async () => {
  const { w, doe } = wereld();
  await doe();
  assert.deepEqual([w.stroom, w.leider], [[false, true], "a"]);
  assert.ok(w.regels.some((r) => /vanzelf overgenomen/.test(r)));
});

test("overname-proef: neemt de reserve niet over, dan gaat Amsterdam toch weer aan", async () => {
  const { w, doe } = wereld({ overname: false });
  await assert.rejects(doe(), /nam het niet over/);
  assert.deepEqual(w.stroom, [false, true]);
});

test("overname-proef: zonder getuige wordt er niets uitgezet", async () => {
  const { w, doe } = wereld({ getuige: "syncing" });
  await assert.rejects(doe(), /er is niets veranderd/);
  assert.deepEqual(w.stroom, []);
});
