/**
 * Servers bijwerken, één voor één, met echte processen (lokale aanbieder): nieuwe versie gevonden → witness,
 * dataserver, leider (na overdracht) → alles op de nieuwe versie, gegevens intact. Daarna een kapotte versie:
 * de eerste server zet zichzelf terug, de update stopt, de rest blijft op de goede versie.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, readDb, startFirstNode, waitFor, zetWachtwoord, nodeDirs } from "./helpers/cluster.js";
import { compareVersions } from "../src/version.js";
import { inWindow } from "../src/cluster/bijwerktijd.js";
import { parseRef } from "../src/cluster/updates.js";
import { updatePrefix as prefixFromCloudinit, userData } from "../src/cluster/cloudinit.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "update-"));
const PW = "slakkenhuis-geheim";
const releaseFile = path.join(base, "release.json");
const digest = (n: number) => "sha256:" + String(n).repeat(64).slice(0, 64);
const release = (version: string, n: number, terug?: string) => fs.writeFileSync(releaseFile, JSON.stringify({ version, image: `ghcr.io/test/eigen-cloud@${digest(n)}`, caddyImage: `ghcr.io/test/eigen-caddy@${digest(n + 1)}`, terug }));

test("hulpjes: versies vergelijken, image-verwijzingen, updater in cloud-init", () => {
  assert.equal(compareVersions("1.0.0.9", "1.0.0.10"), -1);
  assert.equal(compareVersions("1.2", "1.2.0"), 0);
  assert.equal(compareVersions("1.0.0-dev", "1.0.1"), null);
  assert.deepEqual(parseRef("ghcr.io/renevanes/eigen-cloud:latest"), { registry: "ghcr.io", repo: "renevanes/eigen-cloud", tag: "latest", digest: null });
  assert.equal(parseRef(`ghcr.io/a/b@${digest(3)}`)?.digest, digest(3));
  assert.equal(prefixFromCloudinit("ghcr.io/renevanes/eigen-cloud:latest"), "ghcr.io/renevanes/");
  assert.equal(prefixFromCloudinit("eigen-cloud:latest"), null);
  const ud = userData({ cluster: "c", clusterPort: 7946, domain: "x.nl", image: { ref: "ghcr.io/renevanes/eigen-cloud:latest" }, dns: [] } as never,
    { nodeId: "n1", kind: "data", bootstrapUrl: "https://s/x", joinToken: "t", appImage: `ghcr.io/renevanes/eigen-cloud@${digest(5)}` });
  assert.match(ud, new RegExp(`image: ghcr\\.io/renevanes/eigen-cloud@${digest(5)}  # eigen-app`));
  assert.match(ud, /docker pull ghcr\.io\/renevanes\/eigen-cloud@sha256/);
  assert.match(ud, /printf '%s\\n' 'ghcr\.io\/renevanes\/' > \/opt\/eigen\/update-allowed/);
  assert.match(ud, /PathModified=\/opt\/eigen\/data\/update-request\.json/);
});

test("bijwerken: standaard op elk uur, met een venster alleen dan", () => {
  for (let h = 0; h < 24; h++) assert.ok(inWindow([0, 24], new Date(Date.UTC(2026, 0, 1, h))));
  assert.ok(inWindow([3, 5], new Date(Date.UTC(2026, 0, 1, 2, 30))), "03:30 in Nederland");
  assert.ok(!inWindow([3, 5], new Date(Date.UTC(2026, 0, 1, 12))));
});

test("servers bijwerken: rollend, leider als laatste, en terugzetten bij een kapotte versie", { skip: process.env.SKIP_CLUSTER === "1", timeout: 600_000 }, async (t) => {
  release("1.0.0.1", 1);
  Object.assign(process.env, {
    EIGEN_VERSION: "1.0.0.1", EIGEN_LOCAL_UPDATER: "1", EIGEN_RELEASE_URL: `file://${releaseFile}`, EIGEN_RELEASE_CHECK_MS: "3000",
    EIGEN_UPDATE_HEALTH_MS: "15000", EIGEN_BROKEN_VERSION: "1.0.0.3", EIGEN_UPDATE_TIMEOUT_MS: "120000",
  });
  const h = await startFirstNode(base, { autoReplaceAfterMin: 1 });
  t.after(() => { if (!process.env.KEEP) killAll(h); });
  const leaderApi = `http://127.0.0.1:${h.first.http}`;
  await waitFor("3 nodes klaar", () => (readDb(path.join(h.first.dir, "data"), (db) => db.prepare("SELECT COUNT(*) AS n FROM nodes WHERE status = 'ready'").get() as { n: number })?.n ?? 0) === 3, 120_000, 1000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(leaderApi, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })
    .catch((e) => { console.log("logboek van de eerste server:", fs.readFileSync(path.join(h.first.dir, "node.log"), "utf8").split("\n").slice(-40).join("\n")); throw e; })).json.token as string;
  // Via welke node dan ook: schrijfacties gaan vanzelf naar de leider.
  const anyApi = async (p: string, opts: { method?: string; body?: unknown; timeout?: number } = {}) => {
    for (const dir of Object.values(nodeDirs(h))) {
      const log = path.join(path.dirname(dir), "node.log");
      const m = fs.existsSync(log) ? [...fs.readFileSync(log, "utf8").matchAll(/web (\d+)/g)].pop() : null;
      const url = dir.includes("/first/") ? leaderApi : m ? `http://127.0.0.1:${m[1]}` : null;
      if (!url) continue;
      const r = await api(url, p, { ...opts, token }).catch(() => null);
      if (r && r.status < 500) return r;
    }
    throw new Error("geen node bereikbaar");
  };
  const status = async () => (await anyApi("/api/cluster/status")).json;

  const ev = await anyApi("/api/events", { method: "POST", body: { title: "Vóór de update", start: Date.UTC(2026, 10, 3, 9), end: Date.UTC(2026, 10, 3, 10) } });
  assert.equal(ev.status, 200, ev.text);

  await t.test("alle servers op 1.0.0.1; meldingsstand", async () => {
    const st = await waitFor("versies bekend", async () => { const s = await status(); return Object.values(s.update.nodes).every((n: any) => n.version === "1.0.0.1" && n.updater) && Object.keys(s.update.nodes).length === 3 && s; }, 60_000, 1000);
    assert.equal(st.update.available, null);
    const r = await anyApi("/api/cluster/update", { method: "POST", body: { mode: "melden" } });
    assert.equal(r.json.update.mode, "melden");
    assert.equal((await anyApi("/api/cluster/update", { method: "POST", body: { mode: "soms" } })).status, 400);
  });

  await t.test("nieuwe versie: gemeld, niet vanzelf geïnstalleerd", async () => {
    release("1.0.0.2", 2);
    const r = await anyApi("/api/cluster/update", { method: "POST", body: { check: true } });
    assert.equal(r.json.update.available, "1.0.0.2");
    await new Promise((res) => setTimeout(res, 5000));
    const st = await status();
    assert.ok(!st.jobs.some((j: any) => j.type === "update"), "in meldingsstand geen automatische update");
    assert.ok(st.events.some((e: any) => /1\.0\.0\.2 is beschikbaar/.test(e.message)));
  });

  await t.test("nu bijwerken: één voor één, leider als laatste", async () => {
    const before = await status();
    const oldLeader = before.leader;
    assert.equal((await anyApi("/api/cluster/hoofd", { method: "POST", body: { nodeId: oldLeader } })).status, 200);
    const begin = Date.now(), r = await anyApi("/api/cluster/update", { method: "POST", body: { now: true } });
    assert.equal(r.status, 200, r.text);
    const gezien: any[] = []; // wat het scherm Voortgang van updates onderweg laat zien
    const st = await waitFor("alles op 1.0.0.2", async () => {
      const s = await status().catch(() => null), v = (await anyApi("/api/cluster/voortgang").catch(() => null))?.json?.loopt;
      if (v) gezien.push(v);
      return s && Object.values(s.update.nodes).length === 3 && Object.values(s.update.nodes).every((n: any) => n.version === "1.0.0.2") && s.jobs.find((j: any) => j.type === "update")?.status === "done" && s;
    }, 240_000, 2000);
    // De leiding ging weg van de oude leider en kwam terug. Op een drukke machine wisselt hij soms vanzelf, vlak voor de update dat zelf doet.
    assert.ok(st.events.filter((e: any) => e.kind === "leader" && e.ts >= begin).length >= 2, "leiding is overgedragen om de oude leider bij te werken");
    assert.equal(st.leader, oldLeader, "en daarna terug naar de gekozen hoofdcloud");
    assert.equal(st.nodes.filter((n: any) => n.status === "ready").length, 3, "geen server vervangen: op de plek zelf bijgewerkt");
    const msgs = st.events.map((e: any) => e.message).reverse();
    const order = msgs.filter((m: string) => /draait nu versie 1\.0\.0\.2/.test(m)).map((m: string) => m.split(" ")[0]);
    const kinds = Object.fromEntries(st.nodes.map((n: any) => [n.id, n.kind]));
    assert.equal(kinds[order[0]], "witness", `witness eerst (volgorde: ${order.join(", ")})`);
    assert.equal(order.at(-1), oldLeader, "de oude leider als laatste");
    assert.ok(msgs.some((m: string) => /Alle servers draaien nu versie 1\.0\.0\.2/.test(m)));
    const evs = (await anyApi(`/api/events?from=${Date.UTC(2026, 10, 1)}&to=${Date.UTC(2026, 10, 30)}`)).json;
    assert.deepEqual(evs.map((e: any) => e.title), ["Vóór de update"], "gegevens intact");
    assert.equal(st.update.available, null);
    // De voortgang gaat mee als de leiding wisselt, en blijft na afloop staan.
    assert.ok(gezien.length && gezien.every((v) => v.versie === "1.0.0.2" && v.procent > 0 && v.procent < 100 && v.stappen.filter((x: any) => x.soort === "server").length === 3), JSON.stringify(gezien.at(-1)));
    assert.ok(new Set(gezien.map((v) => v.stappen.findIndex((x: any) => x.stand === "bezig"))).size > 1, "onderweg zie je hem verder komen");
    const voortgang = (await anyApi("/api/cluster/voortgang")).json, klaar = voortgang.eerder[0], stappen = klaar.stappen.map((x: any) => x.soort);
    assert.deepEqual([voortgang.loopt, voortgang.versie, klaar.versie, klaar.van, klaar.ok], [null, "1.0.0.2", "1.0.0.2", "1.0.0.1", true]);
    // Wat elke server nu draait, ook de getuige: dat staat bij Updates in één lijst.
    assert.deepEqual(voortgang.nodes.map((n: any) => [n.kind, voortgang.update.nodes[n.id].version, n.isLeader && n.kind === "witness"]).sort(), [["data", "1.0.0.2", false], ["data", "1.0.0.2", false], ["witness", "1.0.0.2", false]]);
    assert.equal(voortgang.nodes.filter((n: any) => n.isLeader).length, 1);
    assert.deepEqual([stappen[0], stappen.filter((x: string) => x === "server").length], ["begin", 3], JSON.stringify(klaar.stappen));
    assert.ok(stappen.indexOf("wissel") > 0 && stappen.lastIndexOf("terug") > stappen.indexOf("wissel"), stappen.join(", "));
  });

  await t.test("terug naar de vorige versie: eerst een back-up, dan één voor één, gegevens blijven", async () => {
    const voor = await waitFor("vorige versie te kiezen", async () => { const s = await status(); return s.update.terug.length && s; }, 60_000, 1000);
    assert.deepEqual(voor.update.terug.map((k: any) => k.version), ["1.0.0.1"]);
    assert.equal((await anyApi("/api/cluster/terug", { method: "POST", body: { version: "1.0.0.0" } })).status, 409, "alleen wat hier draaide");
    const begin = Date.now(), r = await anyApi("/api/cluster/terug", { method: "POST", body: { version: "1.0.0.1" } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.update.running.version, r.json.update.running.terug], ["1.0.0.1", true]);
    const st = await waitFor("alles op 1.0.0.1", async () => {
      const s = await status().catch(() => null);
      return s && Object.values(s.update.nodes).length === 3 && Object.values(s.update.nodes).every((n: any) => n.version === "1.0.0.1") && !s.update.running && s;
    }, 240_000, 2000);
    assert.equal(st.nodes.filter((n: any) => n.status === "ready").length, 3, "geen server vervangen");
    const backup = st.jobs.find((j: any) => j.type === "snapshot" && j.created >= begin), eerste = st.events.filter((e: any) => /draait nu versie 1\.0\.0\.1$/.test(e.message)).at(-1);
    assert.equal(backup?.status, "done"); assert.ok(backup.updated <= eerste.ts, "de back-up is er vóór de eerste server teruggaat");
    assert.equal(st.update.teruggegaan.van, "1.0.0.2");
    const evs = (await anyApi(`/api/events?from=${Date.UTC(2026, 10, 1)}&to=${Date.UTC(2026, 10, 30)}`)).json;
    assert.deepEqual(evs.map((e: any) => e.title), ["Vóór de update"]);
    // En weer vooruit: dat haalt het wachten weg.
    assert.equal((await anyApi("/api/cluster/update", { method: "POST", body: { now: true } })).status, 200);
    const na = await waitFor("weer op 1.0.0.2", async () => { const s = await status().catch(() => null); return s && Object.values(s.update.nodes).every((n: any) => n.version === "1.0.0.2") && !s.update.running && s; }, 240_000, 2000);
    assert.equal(na.update.teruggegaan, null);
  });

  await t.test("kapotte versie: eerste server zet zichzelf terug, update stopt", async () => {
    release("1.0.0.3", 4);
    const r = await anyApi("/api/cluster/update", { method: "POST", body: { now: true } });
    assert.equal(r.status, 200, r.text);
    const st = await waitFor("update mislukt", async () => {
      const s = await status().catch(() => null);
      return s && s.jobs.find((j: any) => j.type === "update" && j.status === "failed") && s;
    }, 180_000, 2000);
    assert.equal(st.update.failed?.version, "1.0.0.3");
    const back = await waitFor("terug op 1.0.0.2", async () => { const s = await status().catch(() => null); return s && Object.values(s.update.nodes).every((n: any) => n.version === "1.0.0.2") && s.nodes.filter((n: any) => n.status === "ready").length === 3 && s; }, 60_000, 2000);
    assert.equal(back.update.available, "1.0.0.3", "nog steeds beschikbaar, maar niet automatisch opnieuw");
    // De geschiedenis weet dat hij is teruggezet, en wat elke server nu draait.
    assert.deepEqual((await anyApi("/api/cluster/voortgang")).json.eerder.slice(0, 1).map((u: any) => [u.versie, u.ok, u.teruggezet]), [["1.0.0.3", false, true]]);
    const nieuw = (await anyApi("/api/watnieuw")).json;
    assert.deepEqual([nieuw.cloud, nieuw.klaar, nieuw.servers.map((s: any) => s.versie), nieuw.servers.map((s: any) => s.rol).sort()], ["1.0.0.2", { versie: "1.0.0.3", van: "1.0.0.2", bezig: false, uitleg: false }, ["1.0.0.2", "1.0.0.2", "1.0.0.2"], ["hoofdserver", "reserve", "scheidsrechter"]]);
    assert.ok(nieuw.bijgehouden > 0);
    // Verse gezondheid vraagt echte DNS. Dat kan langer duren dan één gewone aanroep.
    const hc = await waitFor("gezondheid", async () => {
      const r = await anyApi("/api/health?fresh=1", { timeout: 30_000 }).catch(() => null);
      return r && r.status === 200 && r.json?.checks ? r : null;
    }, 90_000, 1000);
    const sw = hc.json.checks.find((c: any) => c.id === "software");
    assert.equal(sw?.status, "warn");
    assert.match(sw.detail, /lukte niet/);
  });
});

test("cloud met één server: werkt zichzelf bij en houdt zijn gegevens", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  release("1.0.0.1", 1);
  Object.assign(process.env, { EIGEN_VERSION: "1.0.0.1", EIGEN_LOCAL_UPDATER: "1", EIGEN_RELEASE_URL: `file://${releaseFile}`, EIGEN_RELEASE_CHECK_MS: "3000", EIGEN_UPDATE_HEALTH_MS: "15000", EIGEN_BROKEN_VERSION: "1.0.0.3", EIGEN_UPDATE_TIMEOUT_MS: "120000" });
  const h = await startFirstNode(path.join(base, "alleen"), { minDataNodes: 1, witnesses: 0 });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`;
  const db = <T>(sql: string) => readDb(path.join(h.first.dir, "data"), (d) => d.prepare(sql).get() as T);
  await waitFor("server klaar", () => db<{ n: number }>("SELECT COUNT(*) AS n FROM nodes WHERE status = 'ready'")?.n === 1);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const status = async () => (await api(url, "/api/cluster/status", { token })).json;
  assert.equal((await api(url, "/api/events", { method: "POST", token, body: { title: "Blijft staan", start: Date.UTC(2026, 10, 3, 9), end: Date.UTC(2026, 10, 3, 10) } })).status, 200);

  // Zonder iets in te stellen: een nieuwe versie wordt vanzelf en meteen geïnstalleerd, op elk uur van de dag.
  release("1.0.0.1.5", 6);
  await waitFor("vanzelf bijgewerkt", async () => { const s = await status(); return s.update.current === "1.0.0.1.5" && !s.update.running && s; }, 120_000, 1000);

  // Terug: het automatisch bijwerken wacht, tot de nieuwste uitgave zegt dat deze versie niet meer mag (een lek).
  await waitFor("vorige versie te kiezen", async () => (await status()).update.terug[0]?.version === "1.0.0.1");
  assert.equal((await api(url, "/api/cluster/terug", { method: "POST", token, body: { version: "1.0.0.1" } })).status, 200);
  await waitFor("terug", async () => { const s = await status(); return s.update.current === "1.0.0.1" && !s.update.running; }, 120_000, 1000);
  const stil = Date.now();
  await new Promise((r) => setTimeout(r, 10_000)); // drie controles op een nieuwe versie
  const wacht = await status();
  assert.deepEqual([wacht.update.mode, wacht.update.current, wacht.update.available, wacht.update.teruggegaan.van], ["auto", "1.0.0.1", "1.0.0.1.5", "1.0.0.1.5"]);
  assert.ok(!wacht.jobs.some((j: any) => j.type === "update" && j.created >= stil), "niet vanzelf weer vooruit");
  release("1.0.0.1.5", 6, "1.0.0.1.5");
  await waitFor("moet door", async () => { const s = await status(); return s.update.current === "1.0.0.1.5" && !s.update.running; }, 120_000, 1000);
  assert.deepEqual((await status()).update.terug, [], "en terug naar het lek kan niet meer");

  const bijwerken = async (versie: string, n: number) => {
    release(versie, n);
    await waitFor(`${versie} gevonden`, async () => { const r = await api(url, "/api/cluster/update", { method: "POST", token, body: { mode: "melden", check: true } }); return r.json?.update?.available === versie; });
    assert.equal((await api(url, "/api/cluster/update", { method: "POST", token, body: { now: true } })).status, 200);
  };
  await bijwerken("1.0.0.2", 2);
  const st = await waitFor("bijgewerkt", async () => { const s = await status(); return s.update.current === "1.0.0.2" && s.jobs.find((j: any) => j.type === "update")?.status === "done" && s; }, 120_000, 1000);
  assert.equal(st.nodes.filter((n: any) => n.status === "ready").length, 1, "geen tweede server gemaakt");
  assert.deepEqual((await api(url, `/api/events?from=${Date.UTC(2026, 10, 1)}&to=${Date.UTC(2026, 10, 30)}`, { token })).json.map((e: any) => e.title), ["Blijft staan"]);

  await bijwerken("1.0.0.3", 4);
  const terug = await waitFor("teruggezet", async () => { const s = await status(); return s.jobs.some((j: any) => j.type === "update" && j.status === "failed") && s; }, 120_000, 1000);
  assert.equal(terug.update.current, "1.0.0.2", "kapotte versie: vorige versie teruggezet");
});
