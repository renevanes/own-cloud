/** De firewall van de aanbieder voor een tijdelijke server: vlak na het maken neemt een aanbieder dat soms nog niet aan. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Provider } from "../src/cluster/adapters/types.js";
import { zetDicht } from "../src/cluster/oefening/dicht.js";

const aanbieder = (mislukt: number) => { const gevraagd: unknown[] = []; let n = 0; return { gevraagd, p: { protect: async (id: string, tcp: number[]) => { gevraagd.push([id, tcp]); if (n++ < mislukt) throw new Error("409 SERVER_STATE_ILLEGAL"); return "dicht"; } } as unknown as Provider }; };

test("lukt het nog niet, dan probeert hij het opnieuw; is de oefening klaar, dan houdt hij op", async (t) => {
  const fout = mock.method(console, "error", () => {}); t.after(() => fout.mock.restore());
  const a = aanbieder(2); assert.equal(await zetDicht(a.p, "s1", 7946, () => true, 1), true); assert.deepEqual(a.gevraagd, [["s1", [7946]], ["s1", [7946]], ["s1", [7946]]]); assert.equal(fout.mock.callCount(), 0, "onderweg geen foutmelding");
  let nog = 1; const b = aanbieder(99); assert.equal(await zetDicht(b.p, "s2", 7946, () => nog-- > 0, 1), false); assert.equal(b.gevraagd.length, 1); assert.equal(fout.mock.callCount(), 0);
  const c = aanbieder(99); assert.equal(await zetDicht(c.p, "s3", 7946, () => true, 1, 4), false); assert.equal(c.gevraagd.length, 4); assert.equal(fout.mock.callCount(), 1, "blijft het misgaan, dan staat het in het logboek");
  assert.equal(await zetDicht({} as Provider, "s4", 7946, () => true, 1), true, "een aanbieder zonder eigen firewall");
});
