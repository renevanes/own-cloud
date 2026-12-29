/**
 * Een cloud met een hoofdserver en een reserve, zonder scheidsrechter, en een telefoon die meestemt. Met echte servers en een nagebootste telefoon
 * die net als een echte zelf belt. De regels zelf staan in telefoon-stem.test.ts. Met TELEFOON_JAVA (het pad naar de klassen, android/core/test.sh)
 * is die telefoon de Java-code uit de app.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";
import { JavaTelefoon, Telefoonlijn } from "./helpers/telefoonlijn.js";

const PW = "vier losse woorden achterelkaar", basis = fs.mkdtempSync(path.join(os.tmpdir(), "telefoon-cloud-")); let h: Harness, tel: Telefoonlijn | JavaTelefoon | undefined;
after(() => { tel?.stop(); if (h) killAll(h); fs.rmSync(basis, { recursive: true, force: true }); });

test("de telefoon beslist mee: de hoofdserver valt weg, de reserve neemt het over, en zonder telefoon werkt alles ook", { timeout: 300_000 }, async () => {
  h = await startFirstNode(basis, { minDataNodes: 2, witnesses: 0, autoReplaceAfterMin: 60 });
  await waitFor("twee servers", () => (readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status = 'ready'").pluck().get() as number) ?? 0) === 2, 150_000, 500);
  await zetWachtwoord(h, PW);
  const adressen = readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT id, api_url FROM nodes WHERE kind = 'data'").all() as { id: string; api_url: string }[])!, reserve = adressen.find((x) => x.id !== "n-first")!, eerste = adressen.find((x) => x.id === "n-first")!;
  let hier = eerste.api_url; const token = (await waitFor("inloggen", async () => { const r = await api(hier, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token;
  const vraag = (p: string, body?: unknown, method = body ? "POST" : "GET") => api(hier, p, { token, method, body, timeout: 10_000 });
  const stand = async () => (await vraag("/api/cluster/telefoon")).json as { nodig: boolean; waarom: string | null; telefoons: { id: string; naam: string; stemt: boolean; er: boolean }[] };
  const leidt = (id: string) => waitFor(`${id} leidt`, async () => ((await vraag("/api/cluster/status")).json.nodes as { id: string; isLeader?: boolean }[]).find((n) => n.id === id)?.isLeader, 60_000, 200);
  const bewaart = (titel: string) => waitFor(`opslaan: ${titel}`, async () => (await vraag("/api/notities", { titel, tekst: "x" })).status < 300, 30_000);

  assert.partialDeepStrictEqual(await stand(), { nodig: true, waarom: null, hoogstens: 3, eis: { procent: 90, uren: 24 }, telefoons: [], opslag: { aan: false } });
  assert.equal((await api(hier, "/api/cluster/telefoon", { method: "POST", body: { naam: "x" } })).status, 401, "alleen wie is ingelogd");
  const k = await vraag("/api/cluster/telefoon", { naam: "Mijn telefoon" }); assert.equal(k.status, 200, k.text); assert.equal(k.json.host, "cloud.test.nl");
  assert.deepEqual(k.json.servers.map((s: { id: string }) => s.id).sort(), adressen.map((x) => x.id).sort());
  for (const [id, map] of Object.entries(nodeDirs(h))) await waitFor(`${id} kent de telefoon`, () => readDb(map, (d) => String(d.prepare("SELECT value FROM settings WHERE key = 'telefoon_scheids'").pluck().get() ?? "").includes(k.json.id)));
  assert.ok(!Object.values(nodeDirs(h)).some((map) => readDb(map, (d) => String(d.prepare("SELECT value FROM settings WHERE key = 'telefoon_scheids'").pluck().get())).includes(k.json.sleutel)), "de sleutel zelf staat nergens");
  const vreemd = await fetch(`${reserve.api_url}/scheids/lijn`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${"x".repeat(43)}` }, body: JSON.stringify({ wacht: 0, antwoorden: [] }) }); assert.equal(vreemd.status, 401);

  tel = process.env.TELEFOON_JAVA ? new JavaTelefoon(process.env.TELEFOON_JAVA, k.json, basis) : new Telefoonlijn(k.json); const begin = Date.now();
  await waitFor("hij stemt mee", async () => (await stand()).telefoons[0]?.stemt, 60_000, 200); console.log(`# stemt mee na ${Date.now() - begin} ms`);
  await waitFor("en weet dat zelf", () => tel!.bewaard?.members.filter((m) => m.voter).length === 3, 10_000, 100); if (tel instanceof JavaTelefoon) await tel.slaapt(); await bewaart("met telefoon");
  const status = (await vraag("/api/cluster/status")).json; assert.equal(status.nodes.length, 2, "een telefoon is geen server"); assert.ok(!JSON.stringify(status).includes("telefoon:"));

  // De hoofdserver valt weg.
  const weg = Date.now(); process.kill(-pidOf(h, "n-first")!, "SIGSTOP"); hier = reserve.api_url; await leidt(reserve.id); console.log(`# overgenomen na ${Date.now() - weg} ms`); await bewaart("na het overnemen");
  await waitFor("de telefoon telt niet meer mee", async () => (await stand()).telefoons[0]?.stemt === false, 30_000, 200);
  process.kill(-pidOf(h, "n-first")!, "SIGCONT"); await waitFor("hij doet weer mee", async () => (await stand()).telefoons[0]?.stemt, 90_000, 300); await bewaart("met alles terug");

  // De telefoon gaat uit: de cloud merkt er niets van, ook niet als daarna de reserve wegvalt.
  tel.stop(); await waitFor("zonder telefoon", async () => { await bewaart("telefoon uit"); return (await stand()).telefoons[0]?.stemt === false; }, 60_000, 500);
  process.kill(-pidOf(h, "n-first")!, "SIGSTOP"); await new Promise((r) => setTimeout(r, 6000)); await bewaart("zonder telefoon en reserve"); process.kill(-pidOf(h, "n-first")!, "SIGCONT");

  // Loskoppelen terwijl hij met allebei contact heeft: ook de server die er niet over gaat laat hem snel los, en zijn sleutel doet niets meer.
  const java = process.env.TELEFOON_JAVA, na = java ? new JavaTelefoon(java, k.json, basis) : new Telefoonlijn(k.json, 60_000);
  try {
    await waitFor("contact met de cloud", () => (na instanceof JavaTelefoon ? na.regels.some((r) => /"op":[12]/.test(r)) : na.vraagt.size === 2), 90_000); await new Promise((r) => setTimeout(r, 2000));
    assert.deepEqual((await waitFor("loskoppelen", async () => { const r = await vraag(`/api/cluster/telefoon/${k.json.id}`, undefined, "DELETE"); return r.status === 200 && r; })).json.telefoons, []);
    await waitFor("geweigerd", () => (na instanceof JavaTelefoon ? na.regels.includes("geweigerd") : na.laatste.get(reserve.id) === 401 && na.laatste.get("n-first") === 401), 30_000);
  } finally { na.stop(); }
});
