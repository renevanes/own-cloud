/**
 * Geen scherm mag de cloud laten stilstaan, ook niet met een koude schijf. Alles loopt in één draad; een vraag die daar veel leest, houdt iedereen op
 * zolang de schijf bezig is, en na een paar tellen neemt de reserve het over. Deze proef opent elk scherm van een cloud met 15.000 mails en telt wat de
 * hoofddraad zou lezen als er niets in het geheugen stond. Dat getal hangt niet af van hoe snel deze computer is.
 *
 * Valt je scherm om? Lees uit een index in plaats van uit de tabel, of zet de vraag naast de cloud met `ernaast` (src/leesdraad.ts).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hoofddraad-")), MAILS = 15_000, nu = Date.now();
/** MB. Met vier keer zoveel mail is het hooguit vier keer zoveel. */
const HOOGUIT = 1.5;
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "groot.test", MAIL_FROM: "rene@groot.test" });
const { luister, alleVragen, leesmeter } = await import("./helpers/schermen.js"), adressen = luister();
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { vulGroot } = await import("./helpers/grote-cloud.js");
const { defaultCalendar } = await import("../src/users.js");
const { alleOnderdelen } = await import("../src/gebruik/index.js");
const { ALLE, maakSleutel } = await import("../src/platform/sleutels.js");
const app = await buildApp();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elk scherm leest in de hoofddraad maar weinig van de schijf", async (t) => {
  setPassword("proef-wachtwoord"); setSetting("soort_gebruik", "bedrijf"); setSetting("onderdelen", JSON.stringify(Object.fromEntries(alleOnderdelen().map((o) => [o.id, true]))));
  const agenda = defaultCalendar(1); await vulGroot({ db, agenda, mails: MAILS, nu }); await app.ready();
  const meter = leesmeter(db); if (!meter.kan) return t.skip("dit kan alleen op Linux");
  const sleutel = maakSleutel(1, "proef", ALLE, null).token, token = createToken(), teveel: string[] = [], vragen = alleVragen(adressen, { nu, agenda }).filter((v) => v.method !== "PUT");
  assert.ok(vragen.length > 250, `${vragen.length} schermen`);
  let zoeken = 0;
  for (const v of vragen) {
    const headers = { ...v.headers, authorization: `Bearer ${v.url.startsWith("/api/v1") ? sleutel : token}` };
    const { uit, mb, per } = await meter.meet(() => app.inject({ ...v, method: (v.method ?? "GET") as "GET", headers }));
    if (v.url.startsWith("/api/omgevingen/ideeen")) { assert.equal(uit.statusCode, 200, uit.body); zoeken = uit.json().length; }
    if (mb > HOOGUIT) teveel.push(`${mb.toFixed(1)} MB voor ${v.method ?? "GET"} ${v.url}\n${per.slice(0, 3).map((p) => `      ${p.mb.toFixed(1)} MB: ${p.vraag.slice(0, 220)}`).join("\n")}`);
  }
  assert.ok(zoeken > 0, "de proef moet ook echt mail vinden die ergens anders hoort");
  assert.deepEqual(teveel, [], `Deze schermen lezen te veel in de hoofddraad (uitleg bovenaan test/hoofddraad.test.ts):\n    ${teveel.join("\n    ")}`);
});
