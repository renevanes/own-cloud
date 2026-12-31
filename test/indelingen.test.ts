/**
 * Dezelfde cloud bij elke indeling: één server, een reserve zonder scheidsrechter, een opslag die stuk is, en drie servers met gegevens. Overal
 * moeten de schermen werken, de taken aflopen en je gegevens opgeslagen worden, ook als er onderweg een server of opslag wegvalt. Met echte
 * servers en een nagebootste aanbieder. Een nieuw soort taak of scherm dat iets van de indeling aanneemt, hoort hier bij.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";

const PW = "vier losse woorden achterelkaar", basis = fs.mkdtempSync(path.join(os.tmpdir(), "indelingen-")), clouds: Harness[] = [];
after(() => { for (const h of clouds) killAll(h); fs.rmSync(basis, { recursive: true, force: true }); });

/** Alles wat een scherm kan opvragen, uit de app zelf: een nieuw scherm doet dus vanzelf mee. */
const adressen = (async () => {
  Object.assign(process.env, { DATA_DIR: path.join(basis, "app"), MAIL_DOMAINS: "test.nl", MAIL_FROM: "rene@test.nl" });
  const uit = new Set<string>();
  dc.subscribe("fastify.initialization", (m) => (m as { fastify: { addHook: (n: string, f: (r: { method: string | string[]; url: string }) => void) => void } }).fastify.addHook("onRoute", (r) => { if ([r.method].flat().includes("GET") && r.url.startsWith("/api/") && !/[:*]/.test(r.url)) uit.add(r.url); }));
  const app = await (await import("../src/server.js")).buildApp(); await app.ready(); await app.close();
  // De open lijn blijft open, en een download is een heel bestand.
  return [...uit].filter((u) => !/^\/api\/lijn$|export\/download|\.apk$/.test(u)).sort();
})();

interface Server { id: string; kind: string; status: string; isLeader?: boolean; lastContact?: number | null; lag?: number | null }
interface Taak { id: string; type: string; status: string; error: string | null }
async function cloud(naam: string, data: number, beslist: number, plekken: ["replica" | "backup", string][]) {
  const base = path.join(basis, naam), stores: StoreConfig[] = plekken.map(([purpose, country], i) => ({ name: `opslag-${i}`, type: "fs", purpose, country, dir: path.join(base, `opslag-${i}`) }));
  const h = await startFirstNode(base, { minDataNodes: data, witnesses: beslist, autoReplaceAfterMin: 60 }, stores); clouds.push(h);
  let token = "", laatst = "";
  /** Via welke server dan ook: na een storing kan een andere leiden. */
  const urls = () => [...new Set([laatst || `http://127.0.0.1:${h.first.http}`, `http://127.0.0.1:${h.first.http}`, ...(readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT api_url FROM nodes WHERE kind = 'data' AND id != 'n-first' AND api_url IS NOT NULL").pluck().all() as string[]) ?? [])])];
  const vraag = async (p: string, body?: unknown, method = body ? "POST" : "GET") => {
    let fout: unknown;
    for (const u of urls()) try { const r = await api(u, p, { token, method, body, timeout: p.includes("fresh=1") ? 30_000 : 10_000 }); if (r.status !== 502 && r.status !== 503) { laatst = u; return r; } fout = new Error(`${p}: ${r.status} ${r.text.slice(0, 200)}`); } catch (e) { fout = e; }
    throw fout;
  };
  const stand = async () => (await vraag("/api/cluster/status")).json as { nodes: Server[]; jobs: Taak[]; mode?: string };
  const servers = async () => (await stand()).nodes.filter((n) => n.status === "ready");
  await waitFor(`${naam}: servers`, () => (readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status = 'ready'").pluck().get() as number) ?? 0) === data + beslist, 150_000, 500);
  await zetWachtwoord(h, PW);
  token = (await waitFor(`${naam}: inloggen`, async () => { const r = await vraag("/api/login", { password: PW }); return r.status === 200 && r; })).json.token;
  /** Doet een taak en geeft hoe die afliep. Blijft hij hangen, dan faalt de test. */
  const taak = async (type: string, params = {}) => {
    const r = await vraag("/api/cluster/jobs", { type, params }); assert.equal(r.status, 200, `${naam}: ${type}: ${r.text}`);
    return waitFor(`${naam}: ${type} loopt af`, async () => (await stand()).jobs.find((j) => j.id === r.json.id && ["done", "failed", "cancelled"].includes(j.status)), 90_000, 500);
  };
  let n = 0;
  /** Iets opslaan en het teruglezen. */
  const bewaart = async (wanneer: string) => {
    const titel = `notitie ${++n}`;
    await waitFor(`${naam}: opslaan ${wanneer}`, async () => { const r = await vraag("/api/notities", { titel, tekst: "x" }); return r.status < 300 || (r.status < 500 && assert.fail(`${r.status} ${r.text}`)); }, 60_000, 500);
    assert.match((await vraag("/api/notities")).text, new RegExp(titel), `${naam}: teruglezen ${wanneer}`);
  };
  const schermen = async () => {
    const mis: string[] = [], lijst = [...await adressen];
    await Promise.all(Array.from({ length: 6 }, async () => { for (let p = lijst.pop(); p; p = lijst.pop()) { const r = await vraag(p).catch((e) => ({ status: 599, text: String(e) })); if (r.status >= 500) mis.push(`${p}: ${r.status} ${r.text.slice(0, 200)}`); } }));
    assert.deepEqual(mis, [], naam);
  };
  /** De opslag neemt niets meer aan: op de plek van de map staat een bestand. */
  const breekOpslag = (i: number) => { const d = stores[i].dir!; fs.renameSync(d, `${d}-weg`); fs.writeFileSync(d, "stuk"); };
  const zet = (id: string, sein: "SIGKILL" | "SIGSTOP" | "SIGCONT") => process.kill(-pidOf(h, id)!, sein);
  const gezond = async (id: string) => ((await vraag("/api/health?fresh=1")).json.checks as { id: string; detail: string }[]).find((c) => c.id === id)!.detail;
  return { h, vraag, stand, servers, taak, bewaart, schermen, breekOpslag, zet, gezond };
}

describe("elke indeling", { concurrency: 2 }, () => {
  test("één server met één opslag: alles werkt, en er kan onderweg een server bij en weer af", { timeout: 300_000 }, async () => {
    const c = await cloud("een", 1, 0, [["replica", "NL"]]);
    await c.bewaart("aan het begin"); await c.schermen();
    assert.equal((await c.taak("snapshot")).status, "done"); assert.equal((await c.taak("drill")).status, "done");
    assert.match(await c.gezond("cluster.nodes"), /^1 server met je gegevens$/);
    const erbij = await c.taak("spawn", { kind: "data", provider: "local", region: "fra", size: "s", country: "DE" }); assert.equal(erbij.status, "done", erbij.error ?? "");
    assert.match(await c.gezond("cluster.nodes"), /^2 servers met je gegevens · .*niet vanzelf over/);
    // De hoofdserver zelf weg: de nieuwe krijgt de leiding, ook zonder scheidsrechter.
    const weg = await c.vraag("/api/cluster/jobs", { type: "remove", params: { nodeId: "n-first" } }); assert.equal(weg.status, 200, weg.text);
    const nieuw = await waitFor("de nieuwe leidt alleen", async () => { const s = await c.servers(); return s.length === 1 && s[0].id !== "n-first" && s[0].isLeader && s[0].id; }, 90_000, 500);
    assert.ok(nieuw); await c.bewaart("op de nieuwe server");
    assert.equal((await c.taak("snapshot")).status, "done");
  });

  test("een reserve zonder scheidsrechter: valt de reserve weg, dan werkt de cloud door", { timeout: 300_000 }, async () => {
    const c = await cloud("reserve", 2, 0, [["replica", "NL"], ["backup", "FI"]]);
    await c.schermen();
    const z = (await c.vraag("/api/zekerheid")).json; assert.deepEqual(z.plekken.map((p: { soort: string }) => p.soort).sort(), ["hoofd", "kopie", "kopie", "reserve"]);
    const reserve = (await c.servers()).find((n) => !n.isLeader)!.id;
    c.zet(reserve, "SIGSTOP");
    await c.bewaart("zonder reserve"); assert.equal((await c.taak("snapshot")).status, "done");
    assert.ok((await c.servers()).find((n) => n.id === "n-first")!.isLeader);
    c.zet(reserve, "SIGCONT"); await c.bewaart("met de reserve terug");
    // Kiezen wie de hoofdcloud is gaat ook met twee. Is de reserve nog niet bij, dan zegt je cloud dat en verandert er niets.
    await waitFor("de reserve is weer bij", async () => { const r = (await c.servers()).find((n) => n.id === reserve); return r?.lag === 0 && Date.now() - (r.lastContact ?? 0) < 2000; }, 60_000);
    assert.equal((await c.vraag("/api/cluster/hoofd", { nodeId: reserve })).status, 200);
    await waitFor("de reserve leidt", async () => (await c.servers()).find((n) => n.id === reserve)?.isLeader, 60_000); await c.bewaart("na het wisselen");
  });

  test("een opslag die stuk is: taken lopen af, er kan een server bij, en slapen begint niet", { timeout: 300_000 }, async () => {
    const c = await cloud("stuk", 2, 1, [["replica", "NL"], ["replica", "FI"]]);
    c.breekOpslag(0); await c.bewaart("met een kapotte opslag");
    await waitFor("je ziet welke opslag het niet doet", async () => (await c.vraag("/api/zekerheid")).json.plekken.filter((p: { soort: string; werkt: boolean }) => p.soort === "kopie" && !p.werkt).length === 1, 30_000);
    assert.equal((await c.taak("snapshot")).status, "done", "naar de opslag die het wel doet");
    const erbij = await c.taak("spawn", { kind: "data", provider: "local", region: "ams", size: "s", country: "NL" }); assert.equal(erbij.status, "done", erbij.error ?? "");
    assert.equal((await c.vraag("/api/photos/tijd")).status, 200, "is hij erbij, dan kan meteen alles weer"); await c.schermen();
    const slaap = await c.taak("sleep"); assert.equal(slaap.status, "failed"); assert.match(slaap.error!, /opslag-0 neemt nu niets aan/);
    await c.bewaart("na het slapen dat niet doorging"); assert.equal((await c.servers()).length, 4);
  });

  test("drie servers met gegevens: valt de hoofdserver weg, dan neemt een ander het over en lopen de taken door", { timeout: 300_000 }, async () => {
    const c = await cloud("drie", 3, 0, [["replica", "NL"], ["replica", "FI"], ["backup", "SE"]]);
    await c.bewaart("aan het begin"); await c.schermen();
    assert.match(await c.gezond("cluster.nodes"), /^3 servers met je gegevens$/);
    const r = await c.vraag("/api/cluster/jobs", { type: "snapshot", params: {} }); assert.equal(r.status, 200);
    c.zet("n-first", "SIGSTOP");
    const nieuw = await waitFor("een ander leidt", async () => (await c.servers()).find((n) => n.isLeader && n.id !== "n-first")?.id, 60_000);
    await waitFor("de back-up loopt daar af", async () => (await c.stand()).jobs.find((j) => j.id === r.json.id)?.status === "done", 60_000);
    await c.bewaart("na het overnemen");
    c.zet("n-first", "SIGCONT"); await waitFor("één leider, en de oude doet weer mee", async () => { const s = await c.servers(); return s.length === 3 && s.filter((n) => n.isLeader).length === 1; }, 60_000);
    assert.ok(nieuw); await c.bewaart("met alle drie");
  });
});
