/** De pakketten van de Dienst: het instappakket met één server, en of de aangenomen kosten onder de prijs blijven. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { estimateCost } from "../src/broker/prijs/kosten.js";
import { changeBundle } from "../src/broker/billing.js";
import { normalizeCosts } from "../src/broker/brand.js";
import { subverwerkers, voorbeeld } from "../src/broker/juridisch.js";
import { checkPlacement } from "../src/broker/placement.js";

test("instappakket met één server, met de echte kosten en eerlijke voorwaarden", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pakketten-"));
  const b = await createBroker(loadConfig({ BROKER_DATA_DIR: dir, BROKER_LIST_URL: "uit", HETZNER_TOKEN: "t", SCW_SECRET_KEY: "s" }));
  t.after(async () => { await b.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { bundles, costs } = b.ctx.cfg;
  assert.deepEqual(bundles.map((x) => [x.id, x.includes.dataServers, x.includes.witnesses]), [["klein", 1, 0], ["compleet", 2, 1], ["ruim", 3, 1]]);
  for (const x of bundles) {
    assert.equal(checkPlacement(x.placement, null).length, x.placement.length, x.id);
    assert.deepEqual(estimateCost(b.ctx, x)!.unknownSizes, []);
  }
  // cx23 5,99 + 2 × 100 GB × 0,0168 + 1,35 per klant.
  assert.equal(estimateCost(b.ctx, bundles[0])!.total, "10.70");
  assert.ok(10.7 < Number(bundles[0].monthly.value) / 1.21, "het instappakket levert iets op");

  const een = bundles[0].placement[0];
  assert.throws(() => checkPlacement([een, een], null), /heeft een witness nodig/, "twee zonder witness kan niemand beslissen");
  assert.throws(() => checkPlacement([{ ...een, kind: "witness" }], null), /één server/);
  assert.equal(normalizeCosts({ servers: {} }, costs).customerMonthly, "1.35", "oude instellingen zonder deze bedragen blijven werken");

  const v = voorbeeld(b.ctx, "voorwaarden");
  assert.match(v, /Dat geldt niet voor Klein: daar is er één server/);
  const vw = voorbeeld(b.ctx, "verwerkersovereenkomst");
  assert.match(vw, /\*\*Klein\*\*: één server in Falkenstein/);
  assert.match(vw, /Servers van je cloud staan ook bij Hetzner Online GmbH/);
  assert.match(subverwerkers(b.ctx).find((s) => /Hetzner/.test(s.naam))!.doel.join(), /servers van je cloud \(in Duitsland en Finland\)/);

  b.ctx.db.prepare("INSERT INTO customers (id, email, created_at) VALUES ('c', 'k@klant.test', 1)").run();
  b.ctx.db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at) VALUES ('o', 'c', 'compleet', 'k.test', 'own', 'ready', '24.95', '{}', 1)").run();
  await assert.rejects(changeBundle(b.ctx, "o", "klein"), /niet vanzelf/);
});
