/** De verdeler van zware acties: om de beurt, wachten bij te weinig geheugen, en de rem na een onverwachte stop. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-druk-"));
process.env.DATA_DIR = tmp;
const { db, getSetting, setSetting } = await import("../src/db.js");
const { adem, drukControle, drukRonde, geremd, grens, meter, onverwachtGestopt, REM_MS, ruimGeheugen, startDruk, zwaar, zwaarRonde } = await import("../src/druk.js");
await import("../src/drukmelding.js");
const { hulp } = await import("../src/hulp.js");
const { runtime } = await import("../src/cluster/runtime.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const even = (ms: number) => new Promise((r) => setTimeout(r, ms));
const echt = meter.geheugen, ruim = () => ({ vrij: 3000, totaal: 4000 });
meter.geheugen = ruim;
Object.defineProperty(os, "totalmem", { value: () => 2 * 1024 ** 3 }); // een kleine server: één tegelijk

test("zware taken gaan om de beurt; een vaste ronde die al wacht, komt niet nog eens in de rij", async () => {
  let nu = 0, meest = 0; const klaar: string[] = [];
  const werk = (naam: string) => async () => { meest = Math.max(meest, ++nu); await even(30); nu--; klaar.push(naam); };
  const eerste = zwaar("import", werk("import")), tweede = zwaarRonde("scans", werk("scans")), dubbel = zwaarRonde("scans", werk("dubbel")), derde = zwaar("gmail", werk("gmail"));
  await Promise.all([eerste, tweede, dubbel, derde]);
  assert.equal(meest, 1); assert.deepEqual(klaar, ["import", "scans", "gmail"]);
  await assert.rejects(zwaar("import", async () => { throw new Error("stuk"); }), /stuk/);
  assert.equal(await zwaar("import", () => zwaar("scans", async () => "binnenin")), "binnenin", "na een fout is de plek weer vrij, en werk in werk wacht niet op zichzelf");
});

test("is het geheugen bijna op, dan wacht het volgende stukje werk tot er weer ruimte is", async () => {
  assert.equal(grens(2000), 200); assert.equal(grens(16_000), 400); assert.equal(grens(500), 120);
  await even(1050); meter.geheugen = () => ({ vrij: 100, totaal: 2000 });
  let klaar = false; const werk = zwaar("import", async () => { await adem(); klaar = true; });
  await even(1300); assert.equal(klaar, false);
  meter.geheugen = ruim; await werk; assert.equal(klaar, true);
});

test("staan er te veel nieuwe bestanden nog maar op één server, dan houdt een import in en gaat ander werk gewoon door", async (t) => {
  t.after(() => { runtime.achterstand = () => 0; });
  let klaar = false; const werk = zwaar("import", async () => { runtime.achterstand = () => 5; await adem(); klaar = true; });
  await even(50); assert.equal(await zwaar("scans", async () => { await adem(); return "ondertussen"; }), "ondertussen"); assert.equal(klaar, false);
  runtime.achterstand = () => 0; await werk; assert.equal(klaar, true);
});

test("echt te weinig geheugen: het hulpprogramma stopt, niet de cloud", async () => {
  const p = hulp(spawn("sleep", ["30"]), "proef"), weg = new Promise<string | null>((r) => p.on("exit", (_c, s) => r(s)));
  if (process.platform === "linux") assert.equal(fs.readFileSync(`/proc/${p.pid}/oom_score_adj`, "utf8").trim(), "1000");
  assert.equal(ruimGeheugen({ vrij: 150, totaal: 2000 }), null, "krap is nog geen reden");
  assert.equal(ruimGeheugen({ vrij: 80, totaal: 2000 }), "proef"); assert.equal(await weg, "SIGKILL");
  assert.equal(ruimGeheugen({ vrij: 80, totaal: 2000 }), null);
});

test("de rem: na elke onverwachte stop langer wachten, met bericht; de rest gaat door", async () => {
  const t0 = Date.now();
  onverwachtGestopt(["import", "bestaat-niet"], t0);
  assert.equal(geremd("import", t0 + 1), t0 + REM_MS[0]); assert.equal(geremd("scans"), null);
  assert.equal(await zwaar("import", async () => "gedaan"), undefined); assert.equal(await zwaar("scans", async () => "gedaan"), "gedaan");
  assert.equal(drukControle(t0 + 1)?.status, "warn"); assert.equal(drukControle(t0 + REM_MS[0] + 1), null);
  onverwachtGestopt(["import"], t0 + 1000); assert.equal(geremd("import", t0 + 2000), t0 + REM_MS[0], "dezelfde stop telt één keer");
  onverwachtGestopt(["import"], t0 + 10 * 60_000); assert.equal(geremd("import", t0 + 11 * 60_000), t0 + 10 * 60_000 + REM_MS[1]);
  for (const n of [1, 2, 3]) onverwachtGestopt(["gmail"], t0 + n * 3600_000);
  assert.equal(geremd("gmail", t0 + 3 * 3600_000), t0 + 3 * 3600_000 + REM_MS[1], "nieuwe mail wacht nooit langer dan een half uur");
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.zwaar'").pluck().get(), 5);
  setSetting("druk_rem", "{}");
});

test("wat bezig was bij een onverwachte stop, wordt bij het opstarten geremd; na netjes stoppen niet", () => {
  const spoor = path.join(tmp, "druk-bezig.json");
  fs.writeFileSync(spoor, '["import"]');
  let stop = startDruk(); drukRonde(); assert.ok(geremd("import")); stop(); assert.equal(fs.existsSync(spoor), false);
  setSetting("druk_rem", "{}");
  stop = startDruk(); drukRonde(); assert.equal(geremd("import"), null); stop();
});

test("neemt de reserve het over tijdens een zware taak, dan begint die daar niet meteen weer", () => {
  const leider = runtime.isLeader;
  setSetting("druk_bezig", '["backup"]');
  runtime.isLeader = () => false; drukRonde();
  runtime.isLeader = leider; drukRonde(); assert.equal(geremd("backup"), null, "een geplande wissel telt niet");
  runtime.isLeader = () => false; drukRonde();
  runtime.isLeader = leider; runtime.overgenomen = () => true; drukRonde(); assert.ok(geremd("backup"));
  runtime.overgenomen = () => false; assert.ok(getSetting("druk_rem")); meter.geheugen = echt;
});
