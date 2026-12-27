/** Een map uit Bestanden op slot zetten, en de kluis openen met een fysieke sleutel. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kluisslot-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const G: any = await import(new URL("../web/kluis/geheim.js", import.meta.url).href), M: any = await import(new URL("../web/kluis/mappen.js", import.meta.url).href);

const WW = "paarse-olifant-fietst-42";
let app: Awaited<ReturnType<typeof buildApp>>, token = "", ander = "", slot: any, hoofd: Uint8Array, open: any;
const roep = (method: string, url: string, body?: unknown, wie = token) => app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${wie}`, ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r; };
const json = async (method: string, url: string, body?: unknown) => ok(await roep(method, url, body)).json();
const map = async (naam: string, ouder?: number) => (await json("POST", "/api/bestanden/map", { naam, ...(ouder ? { map: ouder } : {}) })).id as number;
async function bestand(naam: string, data: Buffer, ouder: number) {
  const f = new FormData(); f.append("file", new Blob([new Uint8Array(data)]), naam); const r = new Response(f);
  ok(await app.inject({ method: "POST", url: `/api/bestanden/upload?map=${ouder}`, payload: Buffer.from(await r.arrayBuffer()), headers: { authorization: `Bearer ${token}`, "content-type": r.headers.get("content-type")! } }));
}
/** Wat de kluispagina doet, zonder scherm. `stopNa` = na zoveel bestanden breekt het af. */
function toestel(stopNa = Infinity) {
  const items = new Map<string, any>(); let gezet = 0;
  const api = async (method: string, url: string, body?: unknown) => { const r = await roep(method, url, body); if (r.statusCode >= 300) throw Object.assign(new Error(r.json().error), { status: r.statusCode }); return /json/.test(String(r.headers["content-type"])) ? r.json() : new Uint8Array(r.rawPayload); };
  const schrijf = async (inhoud: any, id = crypto.randomUUID() as string, delen = 0) => { await api("PUT", `/api/kluis/items/${id}`, { kop: await open.kop(id, 1, inhoud), versie: 1, delen }); const i = { ...inhoud, id, versie: 1, delen, weg: null }; items.set(id, i); return i; };
  const zet = async (blob: Blob, naam: string, extra: object) => {
    const id = crypto.randomUUID(), sleutel = G.bestandSleutel(), delen = G.aantalDelen(blob.size), doos = await G.inhoud(sleutel, id, delen), i = await schrijf({ soort: "bestand", naam, grootte: blob.size, sleutel, ...extra }, id, delen);
    for (let n = 0; n < delen; n++) await api("PUT", `/api/kluis/items/${id}/delen/${n}`, Buffer.from(await doos.dicht(n, new Uint8Array(await blob.slice(n * G.DEEL, (n + 1) * G.DEEL).arrayBuffer()))));
    gezet++; return i;
  };
  return { items: () => items, api, schrijf, zet, stop: () => gezet >= stopNa, gezet: () => gezet, vrij: () => { stopNa = Infinity; } };
}
const inPrullenbak = () => db.prepare("SELECT COUNT(*) FROM files WHERE deleted_at IS NOT NULL").pluck().get();

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await json("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  ander = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: "lid", password: "lid-wachtwoord-1" } })).json().token;
  const k = await G.maakKluis(WW); hoofd = k.hoofd; await json("POST", "/api/kluis", k.verzoek); slot = await json("GET", "/api/kluis"); open = await G.openKluis(slot.id, hoofd);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een map met submappen gaat naar de kluis; breekt het af, dan blijft het origineel en gaat het later verder", async () => {
  const boven = await map("Medisch"), onder = await map("Uitslagen", boven), groot = crypto.randomBytes(5_000_000);
  await bestand("a.txt", Buffer.from("bovenaan"), boven); await bestand("b.bin", groot, onder); await bestand("leeg.txt", Buffer.alloc(0), onder);
  const k = toestel(1);
  await assert.rejects(M.zetOpSlot(k, await json("GET", `/api/kluis/bron/${boven}`)), /staat nog gewoon in Bestanden/); assert.equal(inPrullenbak(), 0);
  k.vrij(); const r = await M.zetOpSlot(k, await json("GET", `/api/kluis/bron/${boven}`)); assert.equal(r.aantal, 3); assert.equal(k.gezet(), 3, "wat er al stond gaat niet nog een keer");
  assert.equal(inPrullenbak(), 5); ok(await roep("GET", `/api/kluis/bron/${boven}`), 404);
  const b = [...k.items().values()].find((i) => i.naam === "b.bin"), doos = await G.inhoud(b.sleutel, b.id, b.delen), uit = [];
  for (let n = 0; n < b.delen; n++) uit.push(Buffer.from(await doos.open(n, await k.api("GET", `/api/kluis/items/${b.id}/delen/${n}`))));
  assert.ok(Buffer.concat(uit).equals(groot)); assert.deepEqual(M.pad(k.items(), M.mapVan(k.items(), b).id).map((m: any) => m.naam), ["Medisch", "Uitslagen"]);
  // De server ziet geen namen van mappen.
  assert.ok(!JSON.stringify(db.prepare("SELECT kop FROM kluis_items").all()).includes("Uitslagen"));
});

test("intussen iets veranderd of niet alles binnen: dan gaat er niets weg", async () => {
  const m = await map("Papieren"); await bestand("een.txt", Buffer.from("een"), m);
  const k = toestel(), bron = await json("GET", `/api/kluis/bron/${m}`), [f] = bron.items, was = inPrullenbak();
  await bestand("twee.txt", Buffer.from("twee"), m);
  await assert.rejects(M.zetOpSlot(k, bron), /niets weggegooid/); assert.equal(inPrullenbak(), was);
  for (const item of [crypto.randomUUID(), [...k.items().values()].find((i) => i.soort === "map").id]) ok(await roep("POST", "/api/kluis/bron/klaar", { map: m, definitief: true, bestanden: [{ id: f.id, sha: f.sha, item }] }), 409);
  ok(await roep("GET", `/api/kluis/bron/deel/${f.id}/${"0".repeat(64)}/0`), 409);
  const r = await M.zetOpSlot(k, await json("GET", `/api/kluis/bron/${m}`), { definitief: true }); assert.equal(r.aantal, 2); assert.equal(k.gezet(), 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE id = ?").pluck().get(m), 0); assert.equal(inPrullenbak(), was);
});

test("een ander kan er niet bij, en te groot wordt vooraf gezegd", async () => {
  const m = await map("Van mij"); await bestand("x.txt", Buffer.from("x"), m); const b = await json("GET", `/api/kluis/bron/${m}`), [f] = b.items;
  ok(await roep("GET", `/api/kluis/bron/${m}`, undefined, ander), 404); ok(await roep("GET", `/api/kluis/bron/deel/${f.id}/${f.sha}/0`, undefined, ander), 404);
  ok(await roep("POST", "/api/kluis/bron/klaar", { map: m, bestanden: [], definitief: true }, ander), 404); assert.equal(ok(await app.inject({ url: `/api/kluis/bron` }), 401).statusCode, 401);
  assert.match(M.bezwaar({ ...b, items: [{ ...f, grootte: 3e8 }] }, new Map()), /250 MB/); assert.equal(M.bezwaar(b, new Map()), "");
});

test("fysieke sleutel: erbij, openen, wachtwoord uit en weer aan, weghalen", async () => {
  const een = new Uint8Array(crypto.randomBytes(32)), nr = "c".repeat(43), bewaar = async (v: any) => { await json("PUT", "/api/kluis/sleutels", v); slot = await json("GET", "/api/kluis"); };
  await assert.rejects(G.alleenFysiek(slot, hoofd), /eerst een sleutel/);
  await bewaar(await G.fysiekErbij(slot, hoofd, nr, een));
  assert.deepEqual(await G.metFysiek(slot, nr, een), hoofd); await assert.rejects(G.metFysiek(slot, nr, new Uint8Array(32)), /hoort niet bij/); assert.deepEqual(await G.hoofdsleutel(slot, { wachtwoord: WW }), hoofd);
  await bewaar(await G.alleenFysiek(slot, hoofd)); await assert.rejects(G.hoofdsleutel(slot, { wachtwoord: WW })); assert.deepEqual(await G.metFysiek(slot, nr, een), hoofd);
  await assert.rejects(G.fysiekWeg(slot, hoofd, nr), /wachtwoord weer aan/);
  await bewaar(await G.nieuwWachtwoord(slot, hoofd, WW)); assert.ok(!slot.sleutels.alleen); assert.deepEqual(await G.hoofdsleutel(slot, { wachtwoord: WW }), hoofd); assert.equal(slot.sleutels.fysiek.length, 1);
  await bewaar(await G.fysiekWeg(slot, hoofd, nr)); assert.equal(slot.sleutels.fysiek, undefined);
});
