/** Hoe Contacten werkt: wat iemand zelf kiest, en hoe de lijst er dan uitziet (volgorde, kopjes, letters en bladzijden). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "contactgedrag-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { achternaamVan } = await import("../src/contacten/kaart.js");
const { contactgedrag } = await import("../src/contacten/gedrag.js");
const { STANDAARD, inBladen, initialen, letterVan, lettersVan, naamDelen, opVolgorde, toonNaam } = await import("../web/shared/contactorde.js" as string);
let app: Awaited<ReturnType<typeof buildApp>>, rene = "";
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });

before(async () => { app = await buildApp(); setPassword("long-test-password"); rene = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

type Wie = { name: string; achternaam?: string; updated?: number; details?: { bedrijf?: string; groepen?: string[] } };
const mensen = (...namen: string[]): Wie[] => namen.map((name) => ({ name }));
const g = (wat: object = {}) => ({ ...STANDAARD, ...wat });
const namen = (rijen: Wie[], wat: object = {}) => opVolgorde(rijen, g(wat)).map((r: { c: Wie }) => r.c.name);
const kopjes = (rijen: Wie[], wat: object = {}) => opVolgorde(rijen, g(wat)).map((r: { kop: string | null; c: Wie }) => [r.kop, r.c.name]);

test("keuzes per stuk, en het scherm en de cloud kennen dezelfde standaard", async () => {
  assert.deepEqual(STANDAARD, contactgedrag.STANDAARD);
  const zet = (body: unknown, token = rene) => call("PUT", "/api/settings/contactgedrag", body, token), mij = async () => (await call("GET", "/api/me")).json().user.contactgedrag;
  assert.equal(await mij(), undefined);
  await zet({ sorteer: "achternaam" }); await zet({ vorm: "tegels" }); assert.deepEqual(await mij(), { sorteer: "achternaam", vorm: "tegels" });
  for (const fout of [{ sorteer: "leeftijd" }, { duur: "60" }]) assert.equal((await zet(fout)).statusCode, 400, JSON.stringify(fout));
  assert.equal((await zet({ vorm: "lijst" }, "")).statusCode, 401);
});

test("de achternaam van de kaart gaat mee, ook als de regel is afgebroken", async () => {
  assert.equal(achternaamVan("BEGIN:VCARD\r\nFN:Ann Lee Smit\r\nN:Lee Smit;Ann;;;\r\nEND:VCARD\r\n"), "Lee Smit");
  assert.equal(achternaamVan("BEGIN:VCARD\r\nitem1.N;CHARSET=UTF-8:van der\r\n  Berg;Jan;;;\r\nEND:VCARD\r\n"), "van der Berg");
  assert.equal(achternaamVan("BEGIN:VCARD\r\nFN:Mama\r\nNOTE:N:x\r\nEND:VCARD\r\n"), "");
  await call("POST", "/api/contacts/terugzetten", { kaart: "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ann Lee Smit\r\nN:Lee Smit;Ann;;;\r\nEND:VCARD\r\n" });
  assert.equal((await call("GET", "/api/contacts")).json()[0].achternaam, "Lee Smit");
});

test("namen in stukken: tussenvoegsels, haakjes, bedrijven en namen die al omgedraaid zijn", () => {
  const stukken = (c: object) => { const d = naamDelen(c); return [d.voor, d.tussen, d.achter]; };
  assert.deepEqual(stukken({ name: "Jan van der Berg" }), ["Jan", "van der", "Berg"]);
  assert.deepEqual(stukken({ name: "Anna Maria de Vries-Smit" }), ["Anna Maria", "de", "Vries-Smit"]);
  assert.deepEqual(stukken({ name: "Karim El Amrani" }), ["Karim", "", "El Amrani"]);
  assert.deepEqual(stukken({ name: "Berg, Jan van der" }), ["Jan", "van der", "Berg"]);
  assert.deepEqual(stukken({ name: "Ann Lee Smit", achternaam: "Lee Smit" }), ["Ann", "", "Lee Smit"]);
  assert.deepEqual(stukken({ name: "Piet Bos", achternaam: "Lee Smit" }), ["Piet", "", "Bos"], "de naam is later gewijzigd");
  assert.deepEqual(stukken({ name: "Bakkerij de Zon", details: { bedrijf: "bakkerij de zon" } }), ["", "", "Bakkerij de Zon"]);
  assert.deepEqual(stukken({ name: "112 Alarm" }), ["", "", "112 Alarm"]); assert.deepEqual(stukken({ name: "Mama" }), ["", "", "Mama"]); assert.deepEqual(stukken({ name: "" }), ["", "", ""]);
  const om = (name: string) => toonNaam({ name }, g({ naam: "achter" }));
  assert.deepEqual(["Jan van der Berg", "Anna Bakker (werk)", "Mama", "Berg, Jan van der"].map(om), ["Berg, Jan van der", "Bakker, Anna (werk)", "Mama", "Berg, Jan van der"]);
  assert.equal(toonNaam({ name: "Jan van der Berg" }, g()), "Jan van der Berg");
  assert.deepEqual(["Jan van der Berg", "Mama", "112"].map((name) => initialen({ name })), ["JB", "M", "#"]);
  assert.deepEqual(["élodie", "Øystein", "❤️ Mama", "112", "", "ßa"].map(letterVan), ["E", "Ø", "M", "#", "#", "S"]);
});

test("volgorde en kopjes per letter: accenten bij hun letter, cijfers onderaan", () => {
  const wie = mensen("112", "Zoë", "élodie Bos", "Eva Aalders", "anna van Dam", "❤️ Mama", "Øystein", "Otto");
  assert.deepEqual(kopjes(wie), [["A", "anna van Dam"], ["E", "élodie Bos"], ["E", "Eva Aalders"], ["M", "❤️ Mama"], ["O", "Otto"], ["Ø", "Øystein"], ["Z", "Zoë"], ["#", "112"]]);
  assert.deepEqual(namen(wie, { sorteer: "achternaam" }), ["Eva Aalders", "élodie Bos", "anna van Dam", "❤️ Mama", "Otto", "Øystein", "Zoë", "112"]);
  assert.deepEqual(lettersVan(opVolgorde(wie, g({ sorteer: "achternaam", kopjes: "geen" }))), ["A", "B", "D", "M", "O", "Ø", "Z", "#"]);
  const dag = [{ name: "Oud", updated: 1 }, { name: "Nieuw", updated: 9 }];
  assert.deepEqual(kopjes(dag, { sorteer: "nieuwste" }), [["", "Nieuw"], ["", "Oud"]]); assert.deepEqual(lettersVan(opVolgorde(dag, g({ sorteer: "nieuwste" }))), []);
});

test("kopjes per groep en per bedrijf: wie nergens bij hoort staat onderaan", () => {
  const wie: Wie[] = [{ name: "Cor", details: { groepen: ["sport"] } }, { name: "Bea" }, { name: "Anna", details: { groepen: ["Sport", "Familie"], bedrijf: "Zon" } }];
  assert.deepEqual(kopjes(wie, { kopjes: "groep" }), [["Familie", "Anna"], ["Sport", "Anna"], ["Sport", "Cor"], [null, "Bea"]]);
  assert.deepEqual(kopjes(wie, { kopjes: "bedrijf" }), [["Zon", "Anna"], [null, "Bea"], [null, "Cor"]]);
});

test("bladzijden: elk past in de ruimte, niemand valt weg, en een kopje staat nooit alleen onderaan", () => {
  const lijst = opVolgorde(mensen(...Array.from({ length: 60 }, (_, i) => `${"ABCDEFG"[i % 7]}${i}`)), g());
  for (const maat of [{ ruimte: 430, rij: () => 59, kop: 30 }, { ruimte: 430, rij: () => 118, kop: 30, per: 3 }]) {
    const bladen = inBladen(lijst, maat) as { kop: string }[][]; assert.deepEqual(bladen.flat(), lijst);
    for (const blad of bladen) {
      const perKop = new Map<string, number>(); for (const r of blad) perKop.set(r.kop, (perKop.get(r.kop) ?? 0) + 1);
      const hoog = [...perKop.values()].reduce((n, aantal) => n + maat.kop + Math.ceil(aantal / (maat.per ?? 1)) * maat.rij(), 0); assert.ok(hoog <= maat.ruimte, `${hoog} hoog`);
    }
    assert.ok(bladen[0].length >= 6);
  }
  assert.deepEqual(inBladen([], { ruimte: 400, rij: () => 59, kop: 30 }), [[]]);
  assert.equal(inBladen(lijst, { ruimte: 10, rij: () => 59, kop: 30 }).length, 60, "ook op een heel laag scherm steeds één");
});
