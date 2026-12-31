/** "Alleen prijzen" bij de live-test gebruikt de sleutel van een cloud die draait. Er mag dus precies één vraag uit gaan, en niets van het account in beeld komen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const thuis = path.resolve(import.meta.dirname, ".."), lees = (f: string) => fs.readFileSync(path.join(thuis, f), "utf8"), GEHEIM = "sleutel-die-niemand-mag-zien";
/** Vangt elke vraag af en laat ook geen andere verbinding of hulpprogramma toe. */
const vanger = (status: number, inhoud: unknown, mis: boolean) => `data:text/javascript,${encodeURIComponent(`
  import net from "node:net"; import dgram from "node:dgram"; import cp from "node:child_process"; import fs from "node:fs";
  const meld = (x) => fs.writeSync(3, JSON.stringify(x) + "\\n");
  globalThis.fetch = async (url, o = {}) => { meld({ url: String(url), method: o.method ?? "GET", body: o.body ?? null, redirect: o.redirect, auth: o.headers?.authorization }); if (${mis}) throw new Error("mis met ${GEHEIM}"); return new Response(${JSON.stringify(JSON.stringify(inhoud))}, { status: ${status} }); };
  net.Socket.prototype.connect = () => { meld({ anders: "verbinding" }); throw new Error("nee"); };
  dgram.createSocket = () => { meld({ anders: "udp" }); throw new Error("nee"); };
  cp.ChildProcess.prototype.spawn = () => { meld({ anders: "programma" }); throw new Error("nee"); };`)}`;
const draai = (status: number, inhoud: unknown, o: { mis?: boolean; token?: string } = {}) => new Promise<{ code: number; uit: string; vragen: Record<string, unknown>[] }>((klaar) => {
  const p = execFile("/bin/sh", ["-c", `exec "$0" "$@" 3>&2 2>&1`, process.execPath, "--import", vanger(status, inhoud, !!o.mis), path.join(thuis, "scripts/live-prijzen.mjs")], { env: { PATH: process.env.PATH, UPCLOUD_TOKEN: o.token ?? GEHEIM } },
    (e, uit, vragen) => klaar({ code: p.exitCode ?? Number(e?.code ?? 0), uit, vragen: vragen.trim().split("\n").filter(Boolean).map((r) => JSON.parse(r)) }));
});
const EEN = [{ url: "https://api.upcloud.com/1.3/price", method: "GET", body: null, redirect: "error", auth: `Bearer ${GEHEIM}` }];
const prijs = (price: number) => ({ amount: 1, price });
const LIJST = { account: { username: "rekening-van-iemand", credits: 9876 }, prices: { zone: [
  { name: "nl-ams1", "server_plan_2xCPU-4GB": prijs(3), "server_plan_STARTER-1xCPU-1GB": prijs(1), storage_maxiops: prijs(0.03), "server_plan_\u001b[31mraar": prijs(5) },
  { name: "de-fra1", "server_plan_2xCPU-4GB": prijs(3), "server_plan_STARTER-1xCPU-1GB": prijs(2) }, { name: "eigen-plek-van-iemand", "server_plan_EIGEN": prijs(7) }] } };

test("er gaat precies één vraag uit, alleen om te lezen, en er staan alleen namen en prijzen in beeld", async () => {
  const r = await draai(200, LIJST); assert.deepEqual(r.vragen, EEN); assert.equal(r.code, 0);
  assert.deepEqual(r.uit.trim().split("\n"), ["server_plan_2xCPU-4GB: 3 cent per uur, hooguit 20.16 per maand", "server_plan_STARTER-1xCPU-1GB: 1 cent per uur, hooguit 6.72 per maand; 2 cent per uur, hooguit 13.44 per maand"]);
});

test("gaat het mis, dan blijft het bij die ene vraag en staat er niets uit het antwoord", async () => {
  for (const r of [await draai(401, { error: { error_message: `rekening-van-iemand ${GEHEIM}` } }), await draai(503, {}), await draai(200, "tekst"), await draai(200, {}, { mis: true })]) {
    assert.deepEqual(r.vragen, EEN); assert.equal(r.code, 1); assert.doesNotMatch(r.uit, /rekening|sleutel-die/); assert.equal(r.uit.trim().split("\n").length, 1);
  }
  const zonder = await draai(200, LIJST, { token: " " }); assert.deepEqual([zonder.vragen, zonder.code], [[], 2]);
});

test("in GitHub: alleen prijzen draait los van de gewone proef, na goedkeuring, met één sleutel en één opdracht", () => {
  const yml = lees(".github/workflows/live-test.yml"), [kop, onder] = yml.split(/^jobs:\n/m), taken = new Map(onder.split(/^(?=  \S)/m).map((t) => [t.trim().split(":")[0], t])), prijzen = taken.get("prijzen")!;
  // De standaard is lezen. De gewone proef start alleen als iemand die met zoveel woorden kiest.
  const [lezen, gewoon] = [...kop.matchAll(/^          - "(.*)"$/gm)].map((m) => m[1]), als = (t: string) => /^    if: \$\{\{ inputs\.wat == '(.*)' \}\}$/m.exec(t)?.[1];
  assert.match(lezen, /^Alleen prijzen lezen/); assert.match(gewoon, /geld kosten/); assert.ok(kop.includes(`        default: "${lezen}"\n`)); assert.match(kop, /permissions:\n  contents: read\n(?! )/);
  assert.equal(als(prijzen), lezen); assert.match(prijzen, /^    environment: noodgeval\b/m); assert.doesNotMatch(prijzen, /permissions:/);
  assert.ok(taken.size > 1); for (const [naam, t] of taken) if (naam !== "prijzen") assert.equal(als(t), gewoon, `${naam} slaat over bij alleen prijzen`);
  const alle = (r: RegExp) => [...prijzen.matchAll(r)].map((m) => m[1].trim());
  assert.deepEqual(alle(/\brun:(.*)/g), ["node scripts/live-prijzen.mjs"]); assert.deepEqual(alle(/uses: ([^@]+)@/g), ["actions/checkout", "actions/setup-node"]); assert.deepEqual(alle(/secrets\.(\w+)/g), ["UPCLOUD_TOKEN"]);
  assert.doesNotMatch(lees("scripts/live-prijzen.mjs").replace(/\/\*\*[^]*?\*\//g, ""), /\bimport\b|\brequire\b/);
});
