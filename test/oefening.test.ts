/**
 * De oefening zonder je servers, met echte processen: een cloud met gegevens huurt een lege server, haalt zich daar terug uit één back-up, zet er een
 * reserve naast, laat de eerste uitvallen, en ruimt daarna alles op. Aan de echte cloud verandert niets. De enige opslag is een back-up op slot, de
 * strengste indeling: daar bewaart de aanbieder alles wat je wist nog dertig dagen. Eén bestand in die back-up is stuk: de oefening loopt gewoon af, zegt
 * dat, en je cloud zet het bestand zelf weer goed neer.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, servers, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-oefening-")), PW = "slakkenhuis-geheim";

test("je cloud komt terug op lege servers, en de reserve neemt het over", { skip: process.env.SKIP_CLUSTER === "1", timeout: 400_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, emmer = { lock: true, versioning: true, retentionDays: 30, objects: new Map() }; s3.buckets.set("back-up", emmer);
  const h = await startFirstNode(base, { autoReplaceAfterMin: 10, minDataNodes: 1, witnesses: 0, placement: [{ provider: "local", region: "fra", size: "s", country: "DE" }] },
    [{ name: "backup-fi", type: "s3", purpose: "backup", country: "FI", endpoint, bucket: "back-up", accessKey: "a", secretKey: "b" }]);
  t.after(async () => { killAll(h); await s3.close(); });
  const url = `http://127.0.0.1:${h.first.http}`;
  await waitFor("server klaar", async () => (await api(url, "/healthz")).status === 200, 60_000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const ga = async (pad: string, opties: { method?: string; body?: unknown } = {}) => (await api(url, pad, { token, ...opties }));
  for (let i = 0; i < 5; i++) assert.equal((await ga("/api/events", { method: "POST", body: { title: `Afspraak ${i}`, start: Date.UTC(2027, 1, 1 + i, 9), end: Date.UTC(2027, 1, 1 + i, 10) } })).status, 200);

  for (const naam of ["een", "twee"]) { const fd = new FormData(); fd.append("file", new Blob([`inhoud van ${naam}`]), `${naam}.txt`); assert.equal((await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd })).status, 200); }

  // Zonder bewijs dat terughalen lukt, begint hij er niet aan.
  assert.equal((await ga("/api/backuptests/oefening")).json.waarom, "bewijs");
  assert.equal((await ga("/api/backuptests/ramp/nu", { method: "POST" })).status, 409);
  await waitFor("alles staat in de opslag", async () => { const d = (await ga("/api/backuptests")).json.doelen; return d.find((x: any) => x.id === "compleet").stand === "goed" || ((await ga("/api/backuptests/compleet/nu", { method: "POST" })) && false); }, 60_000, 1500);
  await waitFor("volledige proef", async () => { const d = (await ga("/api/backuptests")).json.doelen; return d.find((x: any) => x.id === "terug").gelukt || ((await ga("/api/backuptests/terug/nu", { method: "POST" })) && false); }, 60_000, 1500);
  // De vraag hierboven kan net na het eind van de proef nog een tweede hebben gestart. Die zou het stukke bestand zelf al herstellen, vóór de oefening ernaar kijkt.
  await waitFor("geen proef meer bezig", async () => !(await ga("/api/backuptests")).json.bezig, 60_000, 500);
  const [stuk, versies] = [...emmer.objects].find(([k]) => k.startsWith("blobs/")) as [string, { body: Buffer }[]], heel = versies.at(-1)!.body; versies.at(-1)!.body = Buffer.from("rommel");
  const voor = (await ga("/api/backuptests/oefening")).json;
  assert.equal(voor.waarom === null || voor.waarom === "bezig", true, JSON.stringify(voor));

  if (voor.waarom === null) assert.equal((await ga("/api/backuptests/ramp/nu", { method: "POST" })).status, 200);
  const fases = new Set<string>(); let meeste = 0;
  const uit = await waitFor("oefening klaar", async () => {
    const o = (await ga("/api/backuptests/oefening")).json; if (o.bezig) fases.add(o.bezig.fase); meeste = Math.max(meeste, Object.keys(servers(base)).length);
    return (await ga("/api/backuptests")).json.tests.find((x: any) => x.buiten);
  }, 240_000, 250);
  assert.equal(uit.uit, "mis", JSON.stringify(uit)); const [p] = uit.plekken; assert.deepEqual([p.reden, p.totaal, p.mist, p.stuk, p.nagekeken], ["bestanden", 2, 0, 1, { goed: 0, hersteld: 1, mis: 0, stil: 0 }], JSON.stringify(p));
  const nu = (emmer.objects.get(stuk) as unknown as { body: Buffer }[]).at(-1)!.body; assert.equal(nu.length, heel.length, "het staat weer goed in de back-up");
  await waitFor("alles opgeruimd", async () => !(await ga("/api/backuptests/oefening")).json.bezig, 60_000, 500);
  assert.deepEqual(Object.keys(servers(base)), [], "geen tijdelijke server blijft staan");
  assert.equal(meeste, 2); assert.ok(["terug", "bij", "uitval"].every((f) => fases.has(f)), [...fases].join(" "));
  // De uitslag zegt wat het duurde en wat er terugkwam, en de echte cloud is nog precies zoals hij was.
  assert.ok(uit.oefening.stil > 0 && uit.oefening.terug > 0 && uit.oefening.reserve > 0, JSON.stringify(uit.oefening)); assert.equal(uit.plekken[0].inhoud.afspraken, 5);
  assert.equal((await ga(`/api/events?from=${Date.UTC(2027, 0, 1)}&to=${Date.UTC(2027, 5, 1)}`)).json.filter((e: any) => /^Afspraak \d$/.test(e.title)).length, 5);
  const nodes = (await ga("/api/cluster/status")).json.nodes; assert.equal(nodes.length, 1, JSON.stringify(nodes));
  const over = [...emmer.objects].filter(([k, v]) => k.startsWith("oefening/") && v.at(-1)?.body).map(([k]) => k); assert.deepEqual(over, [], "ook de tijdelijke map is leeg");
});
