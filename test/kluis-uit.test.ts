/** Een map uit de kluis terug naar Bestanden (web/kluis/terug.js, src/kluis/uit.ts). */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kluisuit-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const laad = (naam: string): Promise<any> => import(new URL(`../web/kluis/${naam}.js`, import.meta.url).href);
const G = await laad("geheim"), M = await laad("mappen"), T = await laad("terug");

let app: Awaited<ReturnType<typeof buildApp>>, token = "", ander = "", open: any;
const roep = (method: string, url: string, body?: unknown, wie = token) => app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${wie}`, ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r; };
const json = async (method: string, url: string, body?: unknown) => ok(await roep(method, url, body)).json();
const map = async (naam: string, ouder?: number) => (await json("POST", "/api/bestanden/map", { naam, ...(ouder ? { map: ouder } : {}) })).id as number;
const TOEN = Date.UTC(2024, 4, 5, 10);

/** Wat de kluispagina doet, zonder scherm. `stopNa` = na zoveel verstuurde stukken breekt het af. */
function toestel() {
  const items = new Map<string, any>(), k = { stukken: 0, stopNa: Infinity };
  const api = async (method: string, url: string, body?: unknown) => {
    const r = await roep(method, url, body instanceof Uint8Array ? Buffer.from(body) : body); if (r.statusCode >= 300) throw Object.assign(new Error(r.json().error), { status: r.statusCode });
    if (url.startsWith("/api/kluis/uit/deel/")) k.stukken++;
    return /json/.test(String(r.headers["content-type"])) ? r.json() : new Uint8Array(r.rawPayload);
  };
  const zet = async (id: string, versie: number, delen: number, inhoud: any) => { await api("PUT", `/api/kluis/items/${id}`, { kop: await open.kop(id, versie, inhoud), versie, delen }); const i = { ...inhoud, id, versie, delen, weg: null }; items.set(id, i); return i; };
  const nieuw = (inhoud: any, delen = 0) => zet(crypto.randomUUID(), 1, delen, { gewijzigd: TOEN, ...inhoud });
  const bestand = async (naam: string, data: Buffer, extra: object) => {
    const sleutel = G.bestandSleutel(), delen = G.aantalDelen(data.length), i = await nieuw({ soort: "bestand", naam, grootte: data.length, sleutel, ...extra }, delen), doos = await G.inhoud(sleutel, i.id, delen);
    for (let n = 0; n < delen; n++) await api("PUT", `/api/kluis/items/${i.id}/delen/${n}`, await doos.dicht(n, new Uint8Array(data.subarray(n * G.DEEL, (n + 1) * G.DEEL))));
    return i;
  };
  return Object.assign(k, {
    items: () => items, api, nieuw, bestand, map: (naam: string, extra = {}) => nieuw({ soort: "map", naam, ...extra }), titel: (i: any) => i.naam || i.titel || "Notitie",
    haal: (p: string) => api("GET", p), stop: () => k.stukken >= k.stopNa,
    schrijf: ({ id, versie, delen, weg: _, ...inhoud }: any, erbij: object) => zet(id, versie + 1, delen, { ...inhoud, ...erbij }),
    wis: async (i: any) => { await api("DELETE", `/api/kluis/items/${i.id}`); items.set(i.id, { ...i, weg: Date.now() }); },
  });
}
const over = (k: any) => [...k.items().values()].filter((i) => !i.weg).map((i) => i.naam ?? i.titel).sort();
const lijst = async (id: number) => { const b = await json("GET", `/api/kluis/bron/${id}`), heet = new Map<number, string>([[b.id, b.naam], ...b.items.map((f: any) => [f.id, f.naam])]); return b.items.map((f: any) => `${heet.get(f.ouder)}/${f.naam}`).sort(); };
const inhoudVan = (naam: string) => { const f = db.prepare("SELECT path, updated FROM files WHERE name = ? AND deleted_at IS NULL").get(naam) as { path: string; updated: number }; return { data: fs.readFileSync(path.join(tmp, f.path)), updated: f.updated }; };
const tijdelijk = () => (fs.existsSync(path.join(tmp, "tmp")) ? fs.readdirSync(path.join(tmp, "tmp")).filter((n) => n.startsWith("bestand-uit-")) : []);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await json("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  ander = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: "lid", password: "lid-wachtwoord-1" } })).json().token;
  const k = await G.maakKluis("paarse-olifant-fietst-42"); await json("POST", "/api/kluis", k.verzoek); open = await G.openKluis((await json("GET", "/api/kluis")).id, k.hoofd);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een map met alles erin gaat terug; breekt het af, dan blijft de kluis zoals hij was en gaat het later verder", async () => {
  const k = toestel(), boven = await k.map("Medisch"), onder = await k.map("Uitslagen / bloed", { in: boven.id }), groot = crypto.randomBytes(5_000_000);
  await k.bestand("a.txt", Buffer.from("bovenaan"), { in: boven.id }); await k.bestand("b.bin", groot, { in: onder.id }); await k.bestand("leeg.txt", Buffer.alloc(0), { in: onder.id });
  // Twee dingen met dezelfde naam mag in de kluis.
  await k.bestand("a.txt", Buffer.from("een andere"), { in: boven.id }); await k.nieuw({ soort: "notitie", titel: "Vraag", naam: "Vraag", tekst: "Hoe lang nog?", in: onder.id }); await k.bestand("elders.txt", Buffer.from("x"), {});
  const alles = over(k);
  // Eerst halverwege het grote bestand afgebroken, daarna net erna.
  for (k.stopNa of [2, 5]) { await assert.rejects(T.zetTerug(k, k.items().get(boven.id)), /Alles staat nog in je kluis/); assert.deepEqual(over(k), alles); assert.equal(k.stukken, k.stopNa); }
  k.stopNa = Infinity; let laatste = 0; const r = await T.zetTerug(k, k.items().get(boven.id), { voortgang: (_: string, p: number) => { laatste = p; } });
  assert.deepEqual({ ...r }, { aantal: 5, naam: "Medisch", mis: [] }); assert.ok(laatste > 50 && laatste < 100);
  // Het grote bestand stond er al en ging niet nog een keer: alleen twee keer a.txt en de notitie nog.
  assert.equal(k.stukken, 8); assert.deepEqual(over(k), ["elders.txt"]); assert.deepEqual(tijdelijk().length, 1, "alleen wat bij het afbreken bleef liggen, dat gaat na een uur weg");
  const mappen = db.prepare("SELECT id FROM files WHERE name = 'Medisch' AND deleted_at IS NULL").all() as { id: number }[]; assert.equal(mappen.length, 1);
  const uit = await lijst(mappen[0].id), sub = uit.find((x: string) => x.startsWith("Medisch/Uitslagen")).slice(8); assert.deepEqual(uit, [`${sub}/Vraag.txt`, `${sub}/b.bin`, `${sub}/leeg.txt`, "Medisch/a (2).txt", "Medisch/a.txt", `Medisch/${sub}`].sort());
  assert.ok(inhoudVan("b.bin").data.equals(groot)); assert.equal(inhoudVan("b.bin").updated, TOEN); assert.equal(String(inhoudVan("Vraag.txt").data), "Hoe lang nog?"); assert.equal(inhoudVan("leeg.txt").data.length, 0);
  // In de kluis ligt het nog in de prullenbak.
  assert.equal(db.prepare("SELECT COUNT(*) FROM kluis_items WHERE deleted_at IS NOT NULL").pluck().get(), 7);
});

test("een map komt terug waar hij stond, met een volgnummer als de naam bezet is", async () => {
  const k = toestel(), thuis = await map("Thuis"), oud = await map("Papieren", thuis); ok(await roep("DELETE", `/api/bestanden/${oud}`)); const nieuw = await map("Papieren", thuis); await map("Al bezig", nieuw);
  const m = await k.map("Papieren", { bron: { id: oud } }); await k.bestand("x.txt", Buffer.from("x"), { in: m.id });
  assert.equal((await T.zetTerug(k, m)).naam, "Papieren (2)"); assert.ok((await lijst(thuis)).includes("Papieren (2)/x.txt"));
  // Is die plek er niet meer, dan bovenaan.
  ok(await roep("DELETE", `/api/bestanden/${thuis}`)); const m2 = await k.map("Papieren", { bron: { id: oud } }); await T.zetTerug(k, m2);
  assert.equal(db.prepare("SELECT parent_id FROM files WHERE name = 'Papieren' AND deleted_at IS NULL").pluck().get(), null);
});

test("wat niet opengaat blijft in de kluis, met zijn map; de rest gaat wel", async () => {
  const k = toestel(), m = await k.map("Gemengd"), diep = await k.map("Diep", { in: m.id }), leeg = await k.map("Leeg", { in: m.id }); await k.bestand("goed.txt", Buffer.from("goed"), { in: m.id }); const stuk = await k.bestand("stuk.txt", Buffer.from("stuk"), { in: diep.id });
  k.items().set(stuk.id, { ...stuk, sleutel: G.bestandSleutel() });
  const r = await T.zetTerug(k, m); assert.deepEqual(r.mis, ["stuk.txt"]); assert.equal(r.aantal, 1); assert.deepEqual(over(k), ["Diep", "Gemengd", "stuk.txt"]); assert.ok(k.items().get(leeg.id).weg);
  await assert.rejects(T.zetTerug(k, k.items().get(stuk.id)), /blijft in je kluis/); assert.ok(!k.items().get(stuk.id).weg);
});

test("één bestand of notitie kan ook, en twee keer hetzelfde vragen geeft niets dubbel", async () => {
  const k = toestel(), f = await k.bestand("los.txt", Buffer.from("los"), {}); assert.deepEqual({ ...await T.zetTerug(k, f) }, { aantal: 1, naam: "los.txt", mis: [] }); assert.deepEqual(over(k), []);
  const upload = crypto.randomUUID(), body = { map: 0, naam: "twee.txt", grootte: 4, gewijzigd: TOEN }; ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/0`, Buffer.from("twee")));
  const een = await json("POST", `/api/kluis/uit/bestand/${upload}`, body), nog = await json("POST", `/api/kluis/uit/bestand/${upload}`, body); assert.deepEqual(nog, een);
  const [a, b] = [await json("POST", "/api/kluis/uit/map", { naam: "Net gemaakt" }), await json("POST", "/api/kluis/uit/map", { naam: "Net gemaakt" })]; assert.deepEqual(a, b);
});

test("niet compleet, te groot of van een ander: het gaat niet door", async () => {
  const upload = crypto.randomUUID(), m = await map("Van mij"), body = { map: m, naam: "x.txt", grootte: 10, gewijzigd: TOEN };
  ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/0`, Buffer.from("kort"))); ok(await roep("POST", `/api/kluis/uit/bestand/${upload}`, body), 409); assert.deepEqual(await lijst(m), []);
  ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/0`, Buffer.alloc(G.DEEL + 1)), 413); ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/500`, Buffer.from("x")), 400); ok(await roep("PUT", "/api/kluis/uit/deel/..%2f..%2fx/0", Buffer.from("x")), 400);
  // Een ander kan niet bij je stukken en niet in je map.
  ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/0`, Buffer.from("tien tekens"))); ok(await roep("POST", `/api/kluis/uit/bestand/${upload}`, { ...body, grootte: 11, map: 0 }, ander), 409);
  ok(await roep("PUT", `/api/kluis/uit/deel/${upload}/0`, Buffer.from("tien tekens"), ander)); ok(await roep("POST", `/api/kluis/uit/bestand/${upload}`, { ...body, grootte: 11 }, ander), 404); ok(await roep("POST", "/api/kluis/uit/map", { naam: "x", ouder: m }, ander), 404);
  assert.equal(ok(await app.inject({ method: "POST", url: "/api/kluis/uit/map", payload: { naam: "x" } }), 401).statusCode, 401);
});
