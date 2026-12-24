/** De modellenlijst (gedeeld met Tools), wat wat opvolgt, en wisselen zonder dat de assistent wegvalt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-modellen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", EIGEN_AI_MOTOR: path.resolve("test/helpers/nep-motor.mjs") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { aanrader, drainModel, inGebruik, klaar, modelPad, MODELLEN, opvolger, samenvoegen, stand } = await import("../src/assistent/modellen.js");
const { meldNieuwer } = await import("../src/assistent/nieuwer.js");

const lees = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const kern = lees("kern/ai-modellen.json") as { sleutel: string; soort: string; vervangt?: string }[], eigen = lees("motor/modellen.json") as { id: string; model: string }[];
/** Opvolgers in de gedeelde lijst die we hier bewust niet aanbieden, met de reden. */
const OVERGESLAGEN: Record<string, string> = {};

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", srv: http.Server, traag: (() => void) | null = null;
const inhoud = [crypto.randomBytes(50_000), crypto.randomBytes(60_000)];
const call = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${owner}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const wacht = async (s: string) => { for (let i = 0; i < 200 && stand().stand !== s; i++) await new Promise((r) => setTimeout(r, 20)); assert.equal(stand().stand, s, JSON.stringify(stand())); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  srv = http.createServer((req, res) => { const n = req.url!.endsWith("/nieuw.gguf") ? 1 : 0, stuur = () => res.end(inhoud[n]); if (n) traag = stuur; else stuur(); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  process.env.EIGEN_AI_BRON = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
});
after(async () => { await app.close(); srv.closeAllConnections(); srv.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wie een nieuwe kern overneemt, biedt het nieuwere model ook aan", () => {
  for (const k of kern.filter((x) => x.soort === "taal" && eigen.some((e) => e.model === x.vervangt)))
    assert.ok(eigen.some((e) => e.model === k.sleutel) || OVERGESLAGEN[k.sleutel], `${k.sleutel} volgt ${k.vervangt} op: zet het in motor/modellen.json (motor/LEESMIJ.md) of met de reden in OVERGESLAGEN`);
});

test("wie al een model heeft, houdt precies dat bestand", () => {
  assert.deepEqual(Object.fromEntries(MODELLEN.map((m) => [m.id, path.basename(modelPad(m))])), { ...Object.fromEntries(MODELLEN.map((m) => [m.id, path.basename(modelPad(m))])),
    mini: "mini-fb044e93939a.gguf", midden: "midden-57a1085840f4.gguf", groot: "groot-13c16f426047.gguf" });
});

// Dezelfde gevallen als AiModellenTest.java.
test("opvolgers: over een overgeslagen model heen, en alleen wat past", () => {
  const k = (sleutel: string, vervangt?: string) => ({ sleutel, versie: sleutel, soort: "taal", repo: "r", commit: "c", bestand: "b", grootte: 1, sha256: "s", vervangt }), e = (id: string, model: string, totaal: number) => ({ id, model, naam: id, uitleg: "", geheugen: 1, totaal, kernen: 1 });
  const alle = [k("a"), k("b", "a"), k("c", "b"), k("d", "c")], l = samenvoegen([e("een", "a", 1000), e("drie", "c", 2000), e("vier", "d", 9000)], alle);
  assert.deepEqual(l.map((m) => m.vervangt), [null, "een", "drie"]);
  assert.throws(() => samenvoegen([e("x", "weg", 1)], alle), /weg/);
  const echt = MODELLEN.splice(0, MODELLEN.length, ...l);
  try {
    assert.equal(opvolger(l[0]!, 1500), null); assert.equal(opvolger(l[0]!, 4000)?.id, "drie"); assert.equal(opvolger(l[0]!, 9000)?.id, "vier"); assert.equal(opvolger(l[2]!, 9000), null);
    assert.equal(aanrader(1500, 4)?.id, "een"); assert.equal(aanrader(4000, 4)?.id, "drie");
  } finally { MODELLEN.splice(0, MODELLEN.length, ...echt); }
});

test("een nieuwer model: één bericht, en het oude antwoordt tot het nieuwe klaarstaat", async () => {
  const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex"), oud = MODELLEN[0]!;
  Object.assign(oud, { grootte: inhoud[0]!.length, sha256: sha(inhoud[0]!), bestand: "oud.gguf", geheugen: 1, totaal: 1 });
  const nieuw = { ...oud, id: "mini2", versie: "Proef 9", grootte: inhoud[1]!.length, sha256: sha(inhoud[1]!), bestand: "nieuw.gguf", vervangt: "mini" };
  const berichten = () => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE soort = 'assistent.nieuwer'").all() as { tekst: string; link: string }[];
  await call("PUT", "/api/assistent/model", { model: "mini" }); await wacht("klaar");
  meldNieuwer(); assert.equal(berichten().length, 0, "niets nieuwers, geen bericht");
  MODELLEN.push(nieuw);
  meldNieuwer(); meldNieuwer(); assert.equal(berichten().length, 1); assert.match(berichten()[0]!.tekst, /Proef 9 volgt Qwen3\.5 0\.8B op/); assert.equal(berichten()[0]!.link, "instellingen/assistent");
  db.prepare("DELETE FROM meldingen").run(); meldNieuwer(); assert.equal(berichten().length, 0, "ook later niet nog eens");
  assert.equal((await call("GET", "/api/assistent")).modellen[0].opvolger, "mini2");

  await call("PUT", "/api/assistent/model", { model: "mini2" });
  for (let i = 0; i < 100 && !traag; i++) await new Promise((r) => setTimeout(r, 20));
  const c = (await call("GET", "/api/assistent")).cloud;
  assert.equal(c.stand, "ophalen"); assert.equal(c.model.id, "mini2"); assert.equal(c.gebruikt.id, "mini"); assert.ok(klaar(oud));
  const antwoord = await app.inject({ method: "POST", url: "/api/assistent/antwoord", payload: { vraag: "hallo" }, headers: { authorization: `Bearer ${owner}` } });
  assert.equal(antwoord.statusCode, 200); assert.match(antwoord.body, /"klaar":true/);

  traag!(); await wacht("klaar"); assert.equal(inGebruik()?.id, "mini2");
  await drainModel(); assert.deepEqual(fs.readdirSync(path.dirname(modelPad(nieuw))), [path.basename(modelPad(nieuw))], "het oude is nu weg");
  await call("PUT", "/api/assistent/model", { model: null }); await drainModel(); assert.equal(inGebruik(), null);
});
