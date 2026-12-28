/** Twee clouds onder hetzelfde domein zijn voor de browser dezelfde site: het koekje van de een gaat dan mee met een verzoek vanaf de ander. Dat telt niet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "koekje-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "vanes.eigen.test", MAIL_FROM: "rene@vanes.eigen.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const vraag = async (method: "GET" | "POST", kop: Record<string, string>, url = "/api/calendars") => (await app.inject({ method, url, headers: { cookie: `session=${token}`, ...kop }, ...(method === "POST" ? { payload: { name: "Van elders", color: "#2f6db3" } } : {}) })).statusCode;
const elders = (site: string, mode = "cors") => ({ "sec-fetch-site": site, "sec-fetch-mode": mode, origin: "https://jansen.eigen.test" });

test("je eigen pagina's, een programma en een oude browser merken er niets van", async () => {
  assert.equal(await vraag("GET", {}), 200); assert.equal(await vraag("GET", { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }), 200);
  assert.equal(await vraag("GET", { "sec-fetch-site": "none", "sec-fetch-mode": "navigate" }), 200); assert.equal(await vraag("POST", { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }), 200);
});

test("een andere cloud onder hetzelfde domein kan niets doen met jouw koekje", async () => {
  for (const site of ["same-site", "cross-site"]) for (const mode of ["cors", "no-cors"]) { assert.equal(await vraag("GET", elders(site, mode)), 401); assert.equal(await vraag("POST", elders(site, mode)), 401); }
  assert.equal(await vraag("POST", elders("same-site", "navigate")), 401, "ook geen formulier dat daar verstuurd wordt");
});

test("een gewone link naar je cloud blijft werken, en een sleutel in het verzoek ook", async () => {
  assert.equal(await vraag("GET", elders("same-site", "navigate")), 200); assert.equal(await vraag("GET", { ...elders("cross-site"), cookie: "", authorization: `Bearer ${token}` }), 200);
});
