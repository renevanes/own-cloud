import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bereik-"));
process.env.NODE_ENV = "test"; process.env.DATA_DIR = tmp; process.env.MAIL_FROM = "rene@vanes.test"; process.env.MAIL_DOMAINS = "vanes.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { setSetting } = await import("../src/db.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { bereikCheck } = await import("../src/meldingen/bereik.js");
const app = await buildApp();
setPassword("een-goed-wachtwoord");
const headers = { authorization: `Bearer ${createToken()}` };
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een mailadres is alleen nodig als niets anders je bereikt", async () => {
  assert.equal(bereikCheck().status, "warn");
  // Meldingen staan op deze telefoon uit: de app vraagt dan zonder `na`.
  await app.inject({ url: "/api/meldingen/telefoon", headers }); assert.equal(bereikCheck().status, "warn");
  await app.inject({ url: "/api/meldingen/telefoon?na=0", headers });
  assert.deepEqual([bereikCheck().status, bereikCheck().detail], ["ok", "Je krijgt een melding op je telefoon."]);
  assert.equal(bereikCheck(Date.now() + 8 * 864e5).status, "warn", "de app is al een week niet gezien");
  // Je zette deze soort melding zelf uit.
  await app.inject({ method: "PUT", url: "/api/meldingen/instellingen", headers, payload: { soort: { id: "cloud.gezondheid", telefoon: false } } });
  assert.equal(bereikCheck().status, "warn");
});

test("een adres telt pas als er ook mail naar buiten mag", () => {
  setSetting("alert_email", "rene@elders.test"); setMailOut(false);
  assert.match(bereikCheck().detail, /mail naar buiten staat uit/); assert.equal(bereikCheck().status, "warn");
  setMailOut(true); assert.deepEqual([bereikCheck().status, bereikCheck().detail], ["ok", "Je krijgt een mail op rene@elders.test."]);
});
