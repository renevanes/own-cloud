/** Een map of bestand delen met iemand in een andere cloud (src/verbonden/mappen.ts en daar.ts): Rene hier, Anna in een tweede, echte Eigen Cloud. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tweedeCloud, type Cloud } from "./helpers/tweede-cloud.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verbonden-mappen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "rene.test", MAIL_FROM: "rene@rene.test", SESSION_SECRET: "geheim-van-rene" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js"), { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { werkMensBij } = await import("../src/verbonden/ronde.js"), { toegangTot } = await import("../src/verbonden/slot.js"), { bijSchaduw } = await import("../src/verbonden/schaduw.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", adres = "", anna: Cloud, lid = "";
type Doe = (method: string, url: string, body?: unknown, code?: number) => Promise<any>;
const doe: Doe = async (method, url, body, code = 200) => { const r = await fetch(adres + url, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text(); assert.equal(r.status, code, `${method} ${url}: ${t.slice(0, 300)}`); return t ? JSON.parse(t) : null; };
const bij = async () => { for (const id of db.prepare("SELECT id FROM verbonden_mensen").pluck().all() as string[]) await werkMensBij(id); };
const samen = async () => { for (let i = 0; i < 2; i++) { await bij(); await anna.bij(); } };
const wacht = async <T>(f: () => Promise<T | false | undefined>, wat: string): Promise<T> => { for (let i = 0; i < 200; i++) { const r = await f(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); } throw new Error(`te lang gewacht op ${wat}`); };
async function upload(bij: string, sleutel: string, url: string, naam: string, inhoud: string, code = 200) {
  const f = new FormData(); f.append("lastModified", "1700000000000"); f.append("file", new Blob([inhoud]), naam);
  const r = await fetch(bij + url, { method: "POST", headers: { authorization: `Bearer ${sleutel}` }, body: f }), t = await r.text(); assert.equal(r.status, code, `${url}: ${t.slice(0, 300)}`); return JSON.parse(t);
}
const zetHier = async (naam: string, inhoud: string, map?: number) => (await upload(adres, token, `/api/bestanden/upload${map ? `?map=${map}` : ""}`, naam, inhoud))[0].id as number;
const mapHier = async (naam: string, map: number | null = null) => (await doe("POST", "/api/bestanden/map", { naam, map })).id as number;
const deel = async (id: number, role = "read") => { const s = (await doe("POST", "/api/sharing", { kind: "file", resourceId: id, member: lid, role })).id as string; await samen(); return s; };
/** Anna zegt ja op alles wat openstaat. */
const ja = async () => { for (const u of await anna.doe("GET", "/api/sharing")) if (u.status === "invited") await anna.doe("POST", `/api/sharing/${u.id}/respond`, { accept: true }); await samen(); };
const bronnen = async () => (await anna.doe("GET", "/api/elders")).bronnen as { id: string; naam: string; dienst: string; fout: string | null; lezen: boolean; schrijven?: boolean }[];
const bron = (naam: string) => wacht(async () => (await bronnen()).find((b) => b.naam === naam && !b.lezen), `de map ${naam}`);
const lijst = async (id: string, inMap?: string) => (await anna.doe("GET", `/api/elders/${id}${inMap ? `?in=${encodeURIComponent(inMap)}` : ""}`)).items as { naam: string; ding: string; isMap: boolean; adres?: string; grootte: number }[];
const namen = async (id: string, inMap?: string) => (await lijst(id, inMap)).map((x) => x.naam);
const haal = async (pad: string, kop: Record<string, string> = {}) => { const r = await fetch(anna.adres + pad, { headers: { authorization: `Bearer ${anna.token}`, ...kop } }); return { status: r.status, tekst: await r.text() }; };
const deling = (id: string) => db.prepare("SELECT * FROM resource_shares WHERE id = ?").get(id) as { id: string; member_id: number; resource_id: number; status: string };
/** Rechtstreeks, zoals een andere cloud het zou proberen. */
const dav = (sleutel: string, methode: string, pad: string, kop: Record<string, string> = {}, body?: string) => fetch(adres + pad, { method: methode, headers: { authorization: `Bearer ${sleutel}`, ...kop }, body });

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await app.listen({ port: 0, host: "127.0.0.1" }); adres = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; anna = await tweedeCloud("Anna");
  await anna.doe("POST", "/api/verbonden", { link: (await doe("POST", "/api/verbonden/link")).url }); lid = (await doe("GET", "/api/verbonden")).mensen[0].lid;
});
after(async () => { lokaalVoorTests(false); await anna?.stop(); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een map om te bekijken: pas na ja, blijft hier staan, en gaat mee als er iets verandert", async () => {
  const map = await mapHier("Vakantie"), dag = await mapHier("Dag 1", map), brief = await zetHier("Brief.txt", "Beste Anna", map); await zetHier("Route.txt", "0123456789", dag); await zetHier("Geheim.txt", "niet voor Anna");
  const id = await deel(map);
  assert.deepEqual(await bronnen(), [], "zonder ja is er niets te zien");
  const [u] = await anna.doe("GET", "/api/sharing"); assert.deepEqual([u.name, u.kind, u.status], ["Vakantie", "file", "invited"]);
  await ja(); const b = await bron("Vakantie"); assert.deepEqual([b.dienst, b.fout, b.schrijven], ["Rene", null, undefined]); assert.equal(deling(id).status, "accepted");
  // Bladeren, openen, een stuk ervan, en zoeken.
  const top = await lijst(b.id); assert.deepEqual(top.map((x) => x.naam), ["Dag 1", "Brief.txt"]); assert.deepEqual(await namen(b.id, top[0].ding), ["Route.txt"]);
  assert.deepEqual(await haal(top[1].adres!), { status: 200, tekst: "Beste Anna" });
  const route = (await lijst(b.id, top[0].ding))[0]; assert.deepEqual(await haal(route.adres!, { range: "bytes=2-5" }), { status: 206, tekst: "2345" });
  assert.deepEqual((await anna.doe("GET", `/api/elders/${b.id}?q=route`)).items.map((x: { naam: string }) => x.naam), ["Route.txt"]);
  assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM files"))[0].n, 0, "er staat bij Anna geen kopie");
  // Een eigen kopie kan wel.
  await anna.doe("POST", `/api/elders/${b.id}/kopie?ding=${top[1].ding}`, { map: null }); assert.deepEqual((await anna.sql("SELECT name FROM files")).map((f) => f.name), ["Brief.txt"]);
  // Wat hier verandert, verandert daar ook, hoe diep het ook zit.
  await zetHier("Nieuw.txt", "nieuw", dag); await doe("PATCH", `/api/bestanden/${brief}`, { naam: "Brief aan Anna.txt" }); await samen();
  await wacht(async () => (await namen(b.id, top[0].ding)).length === 2, "het nieuwe bestand"); assert.deepEqual(await namen(b.id), ["Dag 1", "Brief aan Anna.txt"]);
  await doe("DELETE", `/api/bestanden/${brief}`); await samen(); await wacht(async () => (await namen(b.id)).length === 1, "het weggooien");
  await doe("PATCH", `/api/bestanden/${map}`, { naam: "Vakantie 2027" }); await samen(); assert.equal((await bron("Vakantie 2027")).id, b.id);
  // Alleen kijken is alleen kijken, en deze koppeling hoort niet bij Koppelingen.
  await upload(anna.adres, anna.token, `/api/elders/${b.id}/upload`, "x.txt", "x", 403); await anna.doe("POST", `/api/elders/${b.id}/map`, { naam: "x" }, 403); await anna.doe("DELETE", `/api/elders/${b.id}/ding?ding=${route.ding}`, undefined, 403);
  const k = await anna.doe("GET", "/api/koppelingen"); assert.deepEqual([k.koppelingen, k.diensten.filter((d: { id: string }) => d.id === "andere-cloud")], [[], []]); await anna.doe("DELETE", `/api/koppelingen/${b.id}`, undefined, 404); await anna.doe("PUT", `/api/gdrive/${b.id}`, { aan: true }, 404);
});

test("met de sleutel van één map kom je nergens anders bij, en zonder sleutel nergens", async () => {
  const s = db.prepare("SELECT * FROM resource_shares WHERE kind = 'file'").get() as { id: string; member_id: number; resource_id: number; status: string }, m = bijSchaduw(s.member_id)!, { pad, sleutel } = toegangTot(m, s); assert.equal(sleutel.length, 64);
  const buiten = db.prepare("SELECT id FROM files WHERE name = 'Geheim.txt'").pluck().get() as number;
  assert.equal((await dav(sleutel, "PROPFIND", pad, { depth: "1" })).status, 207); assert.equal((await dav(sleutel, "GET", `${pad}Dag%201/Route.txt`)).status, 200);
  for (const p of [`${pad}Geheim.txt`, `${pad}..%2FGeheim.txt`, `${pad}Dag%201/..%2F..%2FGeheim.txt`, `${pad}${buiten}`, "/dav/files/Geheim.txt", "/ocm/dav/Geheim.txt", `/ocm/dav/${crypto.randomUUID()}/Geheim.txt`]) assert.ok([400, 401, 404].includes((await dav(sleutel, "GET", p)).status), p);
  for (const [w, p, kop] of [["PUT", `${pad}x.txt`], ["MKCOL", `${pad}x`], ["DELETE", `${pad}Dag%201/Route.txt`], ["DELETE", pad], ["MOVE", `${pad}Dag%201/Route.txt`, { destination: `${adres}${pad}Weg.txt` }], ["COPY", `${pad}Dag%201/Route.txt`, { destination: `${adres}${pad}Weg.txt` }], ["LOCK", `${pad}Dag%201/Route.txt`]] as [string, string, Record<string, string>?][]) assert.equal((await dav(sleutel, w, p, kop ?? {}, w === "PUT" ? "x" : undefined)).status, 403, `${w} ${p}`);
  assert.equal((await fetch(adres + pad)).status, 401); assert.equal((await dav("onzin", "GET", pad)).status, 401);
  const fout = sleutel.slice(0, 63) + (sleutel.endsWith("A") ? "B" : "A"); assert.equal((await dav(fout, "PROPFIND", pad)).status, 404); assert.equal((await dav(crypto.randomUUID().replaceAll("-", "") + sleutel.slice(32), "PROPFIND", pad)).status, 404);
  // Zo doet Nextcloud het: de sleutel als naam, en geen nummer in het adres.
  const nc = await fetch(`${adres}/ocm/dav/Dag%201/Route.txt`, { headers: { authorization: `Basic ${Buffer.from(`${sleutel}:`).toString("base64")}` } }); assert.deepEqual([nc.status, await nc.text()], [200, "0123456789"]);
});

test("samen wijzigen: uploaden, een map maken, hernoemen, verplaatsen en weggooien", async () => {
  const map = await mapHier("Project"); await zetHier("Plan.txt", "eerste plan", map); const id = await deel(map, "write"); await ja(); const b = await bron("Project"); assert.equal(b.schrijven, true);
  await anna.doe("POST", `/api/elders/${b.id}/map`, { naam: "Van Anna" }); const [vanAnna, plan] = await lijst(b.id); assert.deepEqual([vanAnna.naam, plan.naam], ["Van Anna", "Plan.txt"]);
  await upload(anna.adres, anna.token, `/api/elders/${b.id}/upload?in=${vanAnna.ding}&meer=1`, "Een.txt", "inhoud van Anna"); assert.deepEqual(await upload(anna.adres, anna.token, `/api/elders/${b.id}/upload?in=${vanAnna.ding}`, "Twee.txt", "2"), [{ naam: "Twee.txt" }]);
  assert.deepEqual(await namen(b.id, vanAnna.ding), ["Een.txt", "Twee.txt"]);
  const hier = db.prepare("SELECT * FROM files WHERE name = 'Een.txt'").get() as { id: number; user_id: number; updated: number }; assert.deepEqual([hier.user_id, hier.updated], [1, 1700000000000], "het is van Rene");
  assert.equal(await (await fetch(`${adres}/api/bestanden/${hier.id}/inhoud/Een.txt`, { headers: { authorization: `Bearer ${token}` } })).text(), "inhoud van Anna");
  // Dezelfde naam komt ernaast, nooit eroverheen.
  assert.deepEqual(await upload(anna.adres, anna.token, `/api/elders/${b.id}/upload`, "Plan.txt", "tweede plan"), [{ naam: "Plan (2).txt" }]);
  const tweede = (await lijst(b.id)).find((x) => x.naam === "Plan (2).txt")!; await anna.doe("PATCH", `/api/elders/${b.id}/ding?ding=${tweede.ding}`, { naam: "Beter plan.txt" }); await anna.doe("PATCH", `/api/elders/${b.id}/ding?ding=${tweede.ding}`, { naam: "Plan.txt" }, 409);
  await anna.doe("PATCH", `/api/elders/${b.id}/ding?ding=${tweede.ding}`, { map: vanAnna.ding }); assert.deepEqual([await namen(b.id), await namen(b.id, vanAnna.ding)], [["Van Anna", "Plan.txt"], ["Beter plan.txt", "Een.txt", "Twee.txt"]]);
  await anna.doe("DELETE", `/api/elders/${b.id}/ding?ding=${plan.ding}`); assert.deepEqual(await namen(b.id), ["Van Anna"]);
  assert.deepEqual((await doe("GET", "/api/bestanden?prullenbak=1")).items.map((x: { naam: string }) => x.naam).sort(), ["Brief aan Anna.txt", "Plan.txt"], "Rene kan het terughalen");
  await anna.doe("POST", `/api/elders/${b.id}/map`, { naam: "a/b" }, 400);
  // Hier wordt het alleen kijken: dat geldt meteen, ook als de andere cloud het nog niet weet.
  const m = bijSchaduw(deling(id).member_id)!, { pad, sleutel } = toegangTot(m, deling(id)); db.prepare("UPDATE resource_shares SET role = 'read' WHERE id = ?").run(id);
  assert.equal((await dav(sleutel, "PUT", `${pad}x.txt`, {}, "x")).status, 403); await upload(anna.adres, anna.token, `/api/elders/${b.id}/upload`, "x.txt", "x", 403);
  await samen(); assert.equal((await bron("Project")).schrijven, undefined);
});

test("één bestand delen", async () => {
  const f = await zetHier("Recept.txt", "appeltaart"), id = await deel(f); await ja(); const b = await bron("Recept.txt"), [r] = await lijst(b.id);
  assert.deepEqual([r.naam, r.isMap, await haal(r.adres!)], ["Recept.txt", false, { status: 200, tekst: "appeltaart" }]);
  await doe("PATCH", `/api/bestanden/${f}`, { naam: "Taart.txt" }); await samen(); await wacht(async () => (await namen(b.id))[0] === "Taart.txt", "de nieuwe naam");
  const { sleutel } = toegangTot(bijSchaduw(deling(id).member_id)!, deling(id)); assert.equal(await (await dav(sleutel, "GET", "/ocm/dav/")).text(), "appeltaart", "voor Nextcloud is dit het bestand zelf");
  // Anna wil het niet meer zien.
  await anna.doe("DELETE", `/api/sharing/cloud:${b.id}`); assert.ok(!(await bronnen()).some((x) => x.id === b.id)); await samen(); assert.equal(deling(id).status, "declined"); await anna.doe("DELETE", `/api/sharing/cloud:${b.id}`, undefined, 404);
});

test("uitzetten verbergt alles, intrekken werkt meteen en laat bij de ander niets achter", async () => {
  const b = await bron("Vakantie 2027"), [dag] = await lijst(b.id), [route] = (await lijst(b.id, dag.ding)).filter((x) => x.naam === "Route.txt"), s = deling((db.prepare("SELECT id FROM resource_shares WHERE kind = 'file' AND status = 'accepted' ORDER BY created LIMIT 1").pluck().get()) as string), { pad, sleutel } = toegangTot(bijSchaduw(s.member_id)!, s);
  await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "verplicht", waarde: false }); assert.equal((await dav(sleutel, "GET", `${pad}Dag%201/Route.txt`)).status, 403);
  await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "vrij" }); assert.equal((await dav(sleutel, "GET", `${pad}Dag%201/Route.txt`)).status, 200);
  await anna.doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "verplicht", waarde: false }); assert.deepEqual(await bronnen(), []); await anna.doe("GET", `/api/elders/${b.id}`, undefined, 404); await anna.doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "vrij" }); assert.equal((await bronnen()).length, 2);
  assert.equal((await haal(route.adres!)).status, 200);
  await doe("DELETE", `/api/sharing/${s.id}`); assert.equal((await dav(sleutel, "GET", `${pad}Dag%201/Route.txt`)).status, 404, "nog voordat de andere cloud het weet"); await samen();
  assert.deepEqual((await bronnen()).map((x) => x.naam), ["Project"]); assert.equal((await haal(route.adres!)).status, 404);
  for (const t of ["gdrive_ding", "gdrive_bron", "gdrive_elders"]) assert.equal((await anna.sql(`SELECT COUNT(*) AS n FROM ${t} WHERE koppeling_id = ?`, b.id))[0].n, 0, t);
  // De verbinding verbreken ruimt de rest op.
  const [m] = (await anna.doe("GET", "/api/verbonden")).mensen; await anna.doe("DELETE", `/api/verbonden/${m.id}`); assert.deepEqual(await bronnen(), []); assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM koppelingen"))[0].n, 0); await samen();
  assert.equal((await doe("GET", "/api/verbonden")).mensen[0].gestopt, true);
});
