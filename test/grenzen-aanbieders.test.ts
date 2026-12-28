/** Een aanbieder die "te veel" zegt of niet antwoordt: wachten zoals hij vraagt, en niet elke vraag laten hangen (src/broker/aanroep.ts en grenzen.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ApiError, call, vraagAan, wachtMs } from "../src/broker/aanroep.js";
import { grensVan } from "../src/broker/grenzen.js";
import { losseRonden, maxTegelijk } from "../src/broker/tegelijk.js";

/** Een aanbieder die antwoordt wat `doe` zegt. */
async function nep(t: { after(f: () => unknown): void }, doe: (n: number, req: http.IncomingMessage) => { status: number; kop?: Record<string, string>; body?: unknown }) {
  const st = { n: 0, tijden: [] as number[] };
  const server = http.createServer((req, res) => { st.tijden.push(Date.now()); const a = doe(++st.n, req); res.writeHead(a.status, { "content-type": "application/json", ...a.kop }); res.end(JSON.stringify(a.body ?? {})); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { st, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}
const fout = async (p: Promise<unknown>) => p.then(() => assert.fail("had moeten mislukken"), (e) => e as ApiError);

test("te veel vragen: we wachten zo lang als de aanbieder zegt, en iedereen wacht mee", async (t) => {
  const { st, url } = await nep(t, (n) => (n === 1 ? { status: 429, kop: { "retry-after": "1" } } : { status: 200, body: { goed: true } }));
  assert.deepEqual((await call("Proef", `${url}/a`, {})).json, { goed: true });
  assert.ok(st.tijden[1] - st.tijden[0] >= 950, "na een seconde");
  await Promise.all([1, 2, 3].map(() => call("Proef", `${url}/b`, {})));
  assert.equal(st.n, 5, "daarna gewoon één vraag per keer");
});

test("duurt het te lang, dan hoort de vrager het meteen, en vragen we het ook niet nog eens", async (t) => {
  const { st, url } = await nep(t, () => ({ status: 429, kop: { "retry-after": "7200" } }));
  const e = await fout(call("deSEC", `${url}/domains/`, {})), g = grensVan(e)!;
  assert.equal(e.status, 429); assert.ok(!e.permanent); assert.ok(e.wachtMs! > 7_100_000);
  assert.ok(!g.vol && g.wachtMs > 7_100_000);
  await fout(call("deSEC", `${url}/domains/`, {}));
  assert.equal(st.n, 1);
});

test("bij deSEC telt het schrijven per domein: de ene klant houdt de andere niet op", async (t) => {
  const { url } = await nep(t, (_n, req) => (req.url!.includes("/een.test/") ? { status: 429, kop: { "retry-after": "3600" } } : { status: 200 }));
  const zet = (d: string) => call("deSEC", `${url}/domains/${d}/rrsets/`, { method: "PUT", body: [] });
  assert.equal((await fout(zet("een.test"))).status, 429);
  assert.equal((await zet("twee.test")).status, 200);
});

test("geen antwoord: na drie keer laten we de aanbieder met rust", async (t) => {
  const echt = globalThis.fetch; let n = 0, stil = true;
  globalThis.fetch = (async () => { n++; if (stil) throw Object.assign(new Error("geen antwoord"), { name: "TimeoutError" }); return new Response("{}"); }) as typeof fetch;
  t.after(() => { globalThis.fetch = echt; });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const vraag = () => vraagAan("Stil", "https://stil.test/x", {});
  for (let i = 0; i < 3; i++) assert.equal((await fout(vraag())).status, 0);
  assert.match((await fout(vraag())).message, /al een tijdje niet/); assert.equal(n, 3, "niet nog eens gevraagd");
  t.mock.timers.tick(61_000); stil = false;
  assert.equal((await vraag()).status, 200); assert.equal((await vraag()).status, 200);
});

test("hoelang wachten: seconden, een tijdstip of niets", () => {
  assert.equal(wachtMs("5"), 5000); assert.equal(wachtMs(null), 1000); assert.equal(wachtMs("onzin"), 1000);
  const t = wachtMs(new Date(Date.now() + 60_000).toUTCString()); assert.ok(t > 58_000 && t <= 60_000);
});

test("een volle grens herkennen we, een gewone fout niet", () => {
  const e = (bij: string, status: number, bericht: string, body?: unknown) => grensVan(new ApiError(bij, status, bericht, body));
  const s = e("Scaleway", 403, "quota", { type: "quotas_exceeded", details: [{ resource: "projects", quota: 25 }] })!;
  assert.ok(s.vol); assert.match(s.wat, /projects.*25/);
  assert.ok(e("deSEC", 403, "deSEC 403: Domain limit exceeded.")!.vol);
  assert.ok(e("Hetzner", 403, "x", { error: { code: "resource_limit_exceeded" } })!.vol);
  assert.ok(!e("Hetzner", 403, "x", { error: { code: "resource_limit_exceeded" } })!.op); assert.ok(e("Hetzner", 503, "x", { error: { code: "resource_unavailable" } })!.op, "Hetzner heeft zelf even niets over");
  assert.equal(e("deSEC", 403, "deSEC 403: Verboden"), null); assert.equal(e("Scaleway", 400, "naam klopt niet", { type: "invalid_arguments" }), null); assert.equal(grensVan(new Error("x")), null);
});

test("hooguit zoveel tegelijk, op volgorde, en een ronde die hangt houdt de andere niet op", async () => {
  const plek = maxTegelijk(2); let nu = 0, max = 0; const klaar: number[] = [];
  await Promise.all([1, 2, 3, 4, 5].map((i) => plek(async () => { max = Math.max(max, ++nu); await new Promise((r) => setTimeout(r, 5)); nu--; klaar.push(i); })));
  assert.equal(max, 2); assert.deepEqual(klaar, [1, 2, 3, 4, 5]);
  await assert.rejects(plek(async () => { throw new Error("stuk"); })); assert.equal(await plek(async () => 7), 7, "een fout geeft de plek vrij");
  let los = () => {}, a = 0, b = 0; const hangt = new Promise<void>((r) => { los = r; });
  const ronde = losseRonden({ a: async () => { a++; await hangt; }, b: async () => { b++; } });
  const eerste = ronde(); await new Promise((r) => setTimeout(r, 5)); const tweede = ronde(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([a, b], [1, 2]); los(); await Promise.all([eerste, tweede]);
});
