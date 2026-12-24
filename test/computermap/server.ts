/**
 * De echte cloud voor de proef met een map op een Windows- of Mac-computer (zie proef.ts en .github/workflows/computermap.yml).
 * Windows logt alleen in over https, dus er staat een https-deur voor. Het certificaat maakt de workflow; het geldt alleen voor de proef.
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const dir = process.env.PROEF_DIR!, poort = Number(process.env.PROEF_POORT ?? 8443);
process.env.DATA_DIR = path.join(dir, "data"); process.env.NODE_ENV = "test";
process.env.MAIL_FROM = "rene@map.test"; process.env.MAIL_DOMAINS = "map.test";
// De cloud zelf draait altijd op Linux. Alleen in deze proef staat hij op Windows, en daar bestaat dit bewaarbevel niet voor een leesbestand of map.
if (process.platform === "win32") fs.fsyncSync = () => {};
const { buildApp } = await import("../../src/server.js");
const { setPassword, createToken } = await import("../../src/auth.js");
const { db } = await import("../../src/db.js");
const app = await buildApp();
/** Wat er echt in de cloud staat, buiten de map om. */
app.get("/__test/bestanden", async () => db.prepare("SELECT id, parent_id AS parent, name, is_folder AS map, size, sha256, updated, deleted_at AS weg FROM files").all());
setPassword("lang-proefwachtwoord"); const token = createToken();
const binnen = await app.listen({ port: 0, host: "127.0.0.1" });
const maak = await fetch(`${binnen}/api/security/credentials`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ password: "lang-proefwachtwoord", label: "Map op je computer", scopes: ["bestanden"] }) });
if (!maak.ok) throw new Error(await maak.text());
const { username, password } = await maak.json() as { username: string; password: string };

const log = fs.createWriteStream(path.join(dir, "verzoeken.log"));
const deur = https.createServer({ key: fs.readFileSync(path.join(dir, "sleutel.pem")), cert: fs.readFileSync(path.join(dir, "cert.pem")) }, (req, res) => {
  const naar = http.request(binnen + req.url, { method: req.method, headers: req.headers }, (r) => {
    log.write(`${r.statusCode} ${req.method} ${req.url} ${req.headers["user-agent"] ?? ""}\n`);
    res.writeHead(r.statusCode!, r.headers); r.pipe(res);
  });
  naar.on("error", () => res.destroy()); req.pipe(naar);
});
deur.requestTimeout = 0;
deur.listen(poort, "127.0.0.1", () => {
  // naam en wachtwoord als losse bestanden, zodat PowerShell en bash ze zonder hulp kunnen lezen
  fs.writeFileSync(path.join(dir, "naam"), username); fs.writeFileSync(path.join(dir, "wachtwoord"), password);
  fs.writeFileSync(path.join(dir, "klaar"), binnen);
  console.log("De cloud draait");
});
