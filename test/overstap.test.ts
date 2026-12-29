/**
 * De oefening met overstappen, met echte processen: een cloud start zelf een kleine proefcloud, zet hem uit, laat hem op een andere plek verdergaan, zet de
 * oude weer aan en ziet dat die op slot gaat. Daarna is alles weg en is er aan de echte cloud niets veranderd.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, servers, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-overstap-")), PW = "slakkenhuis-geheim";

test("de proefcloud gaat op een andere plek verder, en de oude gaat op slot", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const kast = path.join(base, "kast");
  const h = await startFirstNode(base, { autoReplaceAfterMin: 10, minDataNodes: 1, witnesses: 0, placement: [{ provider: "local", region: "fra", size: "s", country: "DE" }] },
    [{ name: "kast", type: "fs", purpose: "replica", country: "NL", dir: kast }], undefined, { local: { baseDir: path.join(base, "servers"), stroom: "1" } });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`;
  await waitFor("server klaar", async () => (await api(url, "/healthz")).status === 200, 60_000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const ga = async (pad: string, opties: { method?: string; body?: unknown } = {}) => (await api(url, pad, { token, ...opties }));

  const voor = await waitFor("hij kan beginnen", async () => { const o = (await ga("/api/backuptests/overstap")).json; return o.waarom === null && o; });
  assert.equal(voor.plekken.length, 2); assert.equal(voor.prijs, 0);
  assert.equal((await ga("/api/backuptests/overstap/nu", { method: "POST" })).status, 200);
  assert.equal((await ga("/api/backuptests/overstap/nu", { method: "POST" })).status, 409, "geen twee tegelijk"); assert.equal((await ga("/api/backuptests/oefening")).json.bezig, null);
  const fases = new Set<string>();
  const uit = await waitFor("oefening klaar", async () => { const o = (await ga("/api/backuptests/overstap")).json; if (o.bezig) fases.add(`${o.bezig.fase}${o.bezig.nr}`); return o.laatst; }, 200_000, 200);
  assert.equal(uit.ok, true, JSON.stringify(uit));
  const [eerst, toen] = uit.plekken; assert.notEqual(eerst.plek, toen.plek); assert.deepEqual([eerst.hoort, eerst.er, toen.hoort, toen.er], [0, 0, 4, 4]);
  assert.equal(eerst.uit, true, "de eerste ging echt uit voordat de tweede begon"); assert.equal(eerst.slot.leidde, false, "de oude heeft niet meer geleid"); assert.ok(["wacht0", "wacht1", "slot1"].every((f) => fases.has(f)), [...fases].join(" "));
  await waitFor("alles opgeruimd", async () => !(await ga("/api/backuptests/overstap")).json.bezig, 60_000, 500);
  // Een .tmp is een half bestand van een server die midden in het schrijven uitging; een opslag op schijf telt die nooit mee (FsStore).
  assert.deepEqual(Object.keys(servers(base)), [], "geen tijdelijke server blijft staan"); assert.deepEqual(fs.existsSync(path.join(kast, "oefening")) ? fs.readdirSync(path.join(kast, "oefening"), { recursive: true }).filter((f) => !String(f).endsWith(".tmp") && fs.statSync(path.join(kast, "oefening", String(f))).isFile()) : [], [], "ook de tijdelijke map is leeg");
  // De echte cloud is precies zoals hij was: één server, geen proefgegevens, en hij leidt nog.
  const nodes = (await ga("/api/cluster/status")).json.nodes; assert.equal(nodes.length, 1, JSON.stringify(nodes)); assert.deepEqual((await ga("/api/notities")).json.items.filter((n: any) => /^Proef /.test(n.titel)), []);
  assert.equal((await ga("/api/events", { method: "POST", body: { title: "Gewoon verder", start: Date.UTC(2027, 1, 1, 9), end: Date.UTC(2027, 1, 1, 10) } })).status, 200);
});
