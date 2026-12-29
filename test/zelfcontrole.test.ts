/** Zelfcontrole (src/zelfcontrole): waar je foto's staan, de laatste uitslag van elke telefoon, wie hem ziet, en wat er in het logboek komt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zelfcontrole-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zelf.test", MAIL_FROM: "rene@zelf.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { startLogboek, stopLogboek, logdoos } = await import("../src/centraallog/vang.js");
const { DELEN, uitslagenVan } = await import("../src/zelfcontrole/index.js");
const { nuVan } = await import("../src/verband.js");

const APP = (toestel: string) => `Mozilla/5.0 (Linux; Android 16; ${toestel} Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 (Eigen Cloud-app op google ${toestel})`;
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
let app: Awaited<ReturnType<typeof buildApp>>, ander = 0;
class Toestel {
  cookies: Record<string, string> = {};
  constructor(public ua: string) {}
  async doe(method: string, url: string, payload?: unknown, code = 200) {
    const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { "user-agent": this.ua }, cookies: this.cookies });
    for (const c of r.cookies) if (c.value) this.cookies[c.name] = c.value; else delete this.cookies[c.name];
    assert.equal(r.statusCode, code, r.body); return r.json();
  }
  async in(user: string, password: string) { await this.doe("POST", "/api/login", { user, password }); return this; }
}
const deel = (id: string, stand: string, code: string, meer = {}) => ({ id, stand, code, op: Date.now(), ...meer });
const foto = (user: number, naam: string, extra: { weg?: boolean; bestand?: boolean } = {}) => {
  if (extra.bestand !== false) { fs.mkdirSync(path.join(tmp, "photos"), { recursive: true }); fs.writeFileSync(path.join(tmp, "photos", naam), naam); }
  return db.prepare("INSERT INTO photos (user_id, sha256, filename, taken_at, path, added, size, deleted_at) VALUES (?,?,?,1,?,1,?,?)").run(user, sha(naam), `${naam}.jpg`, `photos/${naam}`, naam.length, extra.weg ? 1 : null).lastInsertRowid;
};
let telefoon: Toestel;

before(async () => {
  app = await buildApp(); await startLogboek(tmp); setPassword("een-lang-wachtwoord");
  telefoon = await new Toestel(APP("Pixel 9")).in("rene@zelf.test", "een-lang-wachtwoord");
  ander = (await telefoon.doe("POST", "/api/users", { name: "Bram", localpart: "bram", password: "bram-wachtwoord-1" })).user.id;
});
after(async () => { stopLogboek(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("van je foto's zegt de cloud of ze er echt staan, en welke de telefoon ter controle terughaalt", async () => {
  foto(1, "een-lange-naam"); const klein = foto(1, "kort"); foto(1, "weggegooid", { weg: true }); foto(1, "zonder-bestand", { bestand: false }); foto(ander, "van-bram");
  const vraag = (...namen: string[]) => telefoon.doe("POST", "/api/zelfcontrole/fotos", { sha256: namen.map(sha) });
  assert.deepEqual(await vraag("een-lange-naam", "weggegooid", "zonder-bestand", "van-bram", "nooit-gezien", "kort"), { staat: ["er", "prullenbak", "nee", "nee", "nee", "er"], proef: { id: String(klein), nr: 5 } });
  assert.deepEqual(await vraag("nooit-gezien"), { staat: ["nee"], proef: null });
  const r = await app.inject({ method: "GET", url: `/api/photos/${klein}/original`, cookies: telefoon.cookies }); assert.equal(sha(r.body), sha("kort"), "de proef komt byte voor byte gelijk terug");
  // Nog niet in de opslag: hier, maar er is nog geen tweede kopie. Daar halen we de proef niet uit.
  db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER)"); db.prepare("INSERT INTO blob_queue (rel, added) VALUES ('photos/kort', 1)").run();
  assert.deepEqual((await vraag("kort", "een-lange-naam")).staat, ["wacht", "er"]); db.exec("DROP TABLE blob_queue");
  await telefoon.doe("POST", "/api/zelfcontrole/fotos", { sha256: ["geen-hash"] }, 400);
});

test("de laatste uitslag van elke telefoon staat in je cloud, alleen voor jou", async () => {
  assert.deepEqual(await telefoon.doe("GET", "/api/zelfcontrole"), { kan: true, uitslagen: [] }); assert.equal(nuVan(1).zelfcontrole, undefined);
  await telefoon.doe("PUT", "/api/zelfcontrole", { versie: "1.337", delen: [deel("fotos", "mis", "ontbreekt", { n: { n: 40, er: 37, mis: 3 } }), deel("mail", "goed", "ok")] });
  const tablet = await new Toestel(APP("Pixel Tablet")).in("rene@zelf.test", "een-lang-wachtwoord"), pc = await new Toestel("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0").in("rene@zelf.test", "een-lang-wachtwoord");
  await tablet.doe("PUT", "/api/zelfcontrole", { versie: "1.337", delen: [deel("offline", "goed", "ok", { n: { seconden: 3 } })] });
  const kort = (r: any) => r.uitslagen.map((u: any) => [u.naam, u.dit, u.delen.length]);
  assert.deepEqual(kort(await telefoon.doe("GET", "/api/zelfcontrole")), [["Google Pixel Tablet", false, 1], ["Google Pixel 9", true, 2]]); assert.deepEqual(kort(await pc.doe("GET", "/api/zelfcontrole")).map((u: any) => u[1]), [false, false]);
  assert.equal(nuVan(1).zelfcontrole, "1 ding niet goed");
  const bram = await new Toestel(APP("Fairphone 5")).in("bram", "bram-wachtwoord-1"); assert.deepEqual((await bram.doe("GET", "/api/zelfcontrole")).uitslagen, []);
  await bram.doe("PUT", "/api/zelfcontrole", { versie: "1.337", delen: [deel("mail", "goed", "ok")] }); assert.equal((await telefoon.doe("GET", "/api/zelfcontrole")).uitslagen.length, 2);
  await telefoon.doe("PUT", "/api/zelfcontrole", { versie: "1", delen: [deel("iets-anders", "goed", "ok")] }, 400); await telefoon.doe("PUT", "/api/zelfcontrole", { versie: "1", delen: [deel("mail", "prima", "ok")] }, 400);
  // Sluit je een telefoon af, dan is zijn uitslag ook weg uit het overzicht.
  const id = (await pc.doe("GET", "/api/toestellen")).toestellen.find((t: any) => t.naam === "Google Pixel Tablet").id; await pc.doe("POST", "/api/toestellen/dicht", { id });
  assert.deepEqual(kort(await pc.doe("GET", "/api/zelfcontrole")).map((u: any) => u[0]), ["Google Pixel 9"]);
});

test("in het logboek komt alleen wat er veranderde, zonder iets van jou", async () => {
  const regels = () => logdoos()!.lees({ aantal: 100, soorten: ["taak"], alles: true }).map((r: any) => r.tekst as string).filter((t) => t.startsWith("Zelfcontrole"));
  const zet = (...delen: object[]) => telefoon.doe("PUT", "/api/zelfcontrole", { versie: "1.337", delen }), begin = regels().length;
  await zet(deel("fotos", "mis", "ontbreekt")); assert.equal(regels().length, begin, "nog hetzelfde");
  await zet(deel("fotos", "goed", "ok"), deel("agenda", "mis", "fout", { fout: "Afspraak bij de tandarts" }));
  await zet(deel("fotos", "goed", "ok"), deel("agenda", "goed", "ok"));
  const l = JSON.stringify(regels()); assert.match(l, /niet goed bij Agenda\./); assert.match(l, /is nu in orde/); assert.doesNotMatch(l, /tandarts/); assert.equal(nuVan(1).zelfcontrole, "Alles werkt");
});

test("een server die het nog niet kent, houdt niets tegen", async () => {
  const was = runtime.featureMissing; runtime.featureMissing = ((f: string) => f === "zelfcontrole-v1") as never;
  try { assert.deepEqual(await telefoon.doe("GET", "/api/zelfcontrole"), { kan: false, uitslagen: [] }); await telefoon.doe("PUT", "/api/zelfcontrole", { versie: "1", delen: [] }, 409); } finally { runtime.featureMissing = was; }
  assert.equal(uitslagenVan(1).length, 1);
});

test("de app, de webapp en de cloud kennen dezelfde onderdelen, en elke uitkomst heeft een zin", () => {
  const web = fs.readFileSync(new URL("../web/features/zelfcontrole.js", import.meta.url), "utf8"), java = ["Zelfcontrole", "ZelfRegels", "KopieActivity", "MainActivity"].map((f) => fs.readFileSync(new URL(`../android/app/src/main/java/nl/eigencloud/app/${f}.java`, import.meta.url), "utf8")).join("\n");
  const lijst = /const DELEN = \{([\s\S]*?)\n\};/.exec(web)![1]!; for (const [id, naam] of Object.entries(DELEN)) assert.ok(lijst.includes(`${id}: ["${naam}"`), `${id} heet in de webapp anders`);
  const zinnen = (id: string) => new RegExp(`\\n  ${id}: \\{([\\s\\S]*?)\\n?  ?\\},\\n(?=  [a-z]+: \\{|\\};)`).exec(web.slice(web.indexOf("const ZINNEN")))?.[1] ?? "";
  for (const [, id, , code] of java.matchAll(/deel\("([a-z]+)", "(goed|let|mis|later|doen|uit)", "([a-z]+)"/g)) if (code !== "uit") assert.match(zinnen(id!), new RegExp(`\\b${code}: `), `${id}.${code} heeft geen zin`);
});
