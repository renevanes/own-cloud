/** De losse stijlen (stijlen/, src/stijlen): elk pakket klopt en is leesbaar, een pakket kan niets van buiten halen, en de app krijgt alleen wat hij koos. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-stijlen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "stijlen.test"; process.env.MAIL_FROM = "owner@stijlen.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { fout, leesMap, VORMEN } = await import("../src/stijlen/pakket.js");
const { stijl: kort, stijlnamen } = await import("../src/stijlen/index.js");
const kleur = await import("../web/shared/stijl.js" as string), tekening = await import("../web/shared/bouwstenen.js" as string);
const MAPPEN = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const haal = (url: string, metToken = true, extra: object = {}) => app.inject({ url, headers: metToken ? { authorization: `Bearer ${token}`, ...extra } : {} });
const kies = async (body: object) => { const r = await app.inject({ method: "PUT", url: "/api/settings/thema", headers: { authorization: `Bearer ${token}` }, payload: body }); assert.equal(r.statusCode, 200, r.body); return r.json().thema; };

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke map in stijlen/ is een goed pakket, met plaatjes, een licentie bij het lettertype en uitleg in elke taal", () => {
  assert.ok(MAPPEN.length >= 3); assert.deepEqual(stijlnamen().map(([id]) => id), MAPPEN);
  for (const id of MAPPEN) {
    const { stijl, bestanden } = leesMap("stijlen", id); assert.ok(stijl.over.en, `${id}: over in het Engels`);
    for (const b of ["vandaag", "mail", "agenda"]) assert.ok(bestanden.has(`${b}.webp`), `node scripts/stijlbeelden.mjs ${id}`);
    if (stijl.letter) assert.match(bestanden.get("letter.txt")!.toString(), /SIL Open Font License/i, id);
  }
});

test("elke stijl is leesbaar met zijn eigen kleuren en met elk thema, ook op het vlak bovenaan", () => {
  for (const id of MAPPEN) for (const thema of Object.keys(kleur.THEMAS)) for (const eigen of [undefined, "#ffff00", "#000000", "#ff00ff"]) for (const soort of ["licht", "donker", "zwart"]) {
    const t = kleur.maakStijl({ skin: id, pakket: kort(id), thema, kleur: eigen }, null)[soort], eis = thema === "contrast" ? 7 : 4.5, wat = `${id} ${thema} ${eigen ?? ""} ${soort}`;
    const paren = [...["--text", "--muted", "--accent", "--warn", "--danger"].flatMap((k) => ["--panel", "--bg", "--sunk"].map((v) => [k, v])), ["--accent", "--accent-soft"], ["--accent", "--accent-ink"], ["--text", "--accent-soft"], ["--tek-zacht", "--tek"], ...(t["--held"] ? [["--held-inkt", "--held"], ["--held-zacht", "--held"]] : [])];
    for (const [a, b] of paren) { const c = kleur.contrast(t[a], t[b]), nodig = a.startsWith("--held") || a.startsWith("--tek") ? 4.5 : eis; assert.ok(c >= nodig, `${wat}: ${a} op ${b} is ${c.toFixed(2)}`); }
    assert.ok(kleur.contrast(t["--tweede"], t["--held"] ?? t["--panel"]) >= 2, `${wat}: --tweede is te zien`);
  }
});

test("een pakket dat iets van buiten haalt, andere schermen raakt of vormen vraagt die niet bestaan, doet niet mee", () => {
  const goed = leesMap("stijlen", "atlas"), met = (s: object, css?: string, extra: [string, Buffer][] = []) => fout("atlas", { ...goed.stijl, ...s } as typeof goed.stijl, new Map([...goed.bestanden, ...(css === undefined ? [] : [["stijl.css", Buffer.from(css)] as [string, Buffer]]), ...extra]));
  assert.equal(met({}), null); const in_ = (r: string) => `:root[data-skin=atlas] { ${r} }`; assert.equal(met({}, in_("& a { color: red; }")), null);
  for (const css of [in_("& a { background: url(https://elders.test/x.png); }"), in_("& a { background: url('//elders.test/x.png'); }"), in_("& a { background: url(/api/me); }"), in_("& a { background: url(../rapport/lijnen.svg); }"), '@import "x.css";', in_("& a { background: image-set('https://x.test/a' 1x); }"), "a { color: red; }", `${in_("")} body { display: none; }`, ":root[data-skin=rapport] { color: red; }", in_("& a {"), in_("} }")]) assert.ok(met({}, css), css);
  for (const s of [{ id: "rapport" }, { naam: "<b>" }, { versie: 0 }, { kleur: { h: 1, c: 1, kleur: "red" } }, { held: { l: 0.9, c: 0 } }, { letter: 'x"; }' }, { vormen: { dag: "iets" } }, { vormen: { iets: "rug" } }, { over: {} }, { hoeken: "scheef" }]) assert.ok(met(s), JSON.stringify(s));
  assert.ok(met({}, undefined, [["code.js", Buffer.from("x")]])); assert.ok(met({}, undefined, [["groot.webp", Buffer.alloc(500_000)]]));
});

test("kiezen: de beschrijving komt met je account mee, en alles staat onder een adres dat bij de inhoud hoort", async () => {
  const { stijlen } = (await haal("/api/stijlen")).json(); assert.deepEqual(stijlen.map((s: { id: string }) => s.id), MAPPEN); assert.deepEqual(Object.keys(stijlen[0].beelden), ["vandaag", "mail", "agenda"]);
  assert.equal((await haal("/api/stijlen", false)).statusCode, 401);
  const en = (await haal("/api/stijlen", true, { "accept-language": "en" })).json().stijlen; assert.notEqual(en[0].over, stijlen[0].over);
  assert.equal((await kies({ skin: "rapport" })).pakket.pad, stijlen.find((s: { id: string }) => s.id === "rapport").pad);
  const { pakket, skin } = (await haal("/api/me")).json().user.thema; assert.equal(skin, "rapport"); assert.equal(pakket.id, "rapport");
  assert.equal((await kies({ thema: "zee" })).pakket.id, "rapport"); assert.equal((await kies({ skin: "glas" })).pakket, undefined); await kies({ skin: null, thema: null });
  // Het inlogscherm heeft je stijl ook, dus zonder inloggen. De opmaak is klaar voor oudere toestellen.
  const css = await haal(`${pakket.pad}/stijl.css`, false); assert.equal(css.statusCode, 200); assert.match(css.headers["cache-control"] as string, /immutable/); assert.match(css.headers["content-type"] as string, /text\/css/); assert.doesNotMatch(css.body, /&/, "geen geneste regels");
  assert.equal((await haal(`${pakket.pad}/letter.woff2`, false)).headers["content-type"], "font/woff2");
  // Een bestand in een waarde (`--kop-vlak: url("lijnen.svg")`) zoekt de browser naast de opmaak van de app: daarom staat overal het hele adres.
  for (const { id, beelden } of stijlen) { const pad = beelden.vandaag.replace(/\/[^/]+$/, ""), blad = (await haal(`${pad}/stijl.css`, false)).body; for (const [, adres] of blad.matchAll(/url\("?([^")]+)"?\)/g)) assert.ok(adres.startsWith(`${pad}/`) || /^(data:|#)/.test(adres), `${id}: ${adres}`); }
  // Een ander adres dan nu: wel geven (tijdens een update hebben servers verschillende versies), niet laten bewaren.
  assert.equal((await haal("/stijlen/rapport/1-anders/stijl.css", false)).headers["cache-control"], "no-store");
  for (const weg of ["/stijlen/bestaatniet/1-x/stijl.css", `${pakket.pad}/stijl.json`, `${pakket.pad}/..%2f..%2fpackage.json`, `${pakket.pad}/geheim.css`]) assert.equal((await haal(weg, false)).statusCode, 404, weg);
});

test("elke vorm tekent iets, ook zonder gegevens, en nooit iets onmogelijks", () => {
  const soorten = { dag: [{ nu: 10, breed: 360, items: [] }, { nu: 23.9, breed: 900, items: [{ a: 0, b: 24, eerst: false, tijd: "00:00" }, { a: 23, b: 25, eerst: true, tijd: "23:00" }] }], cijfers: [{ getal: 0, reeks: [0, 0, 0, 0, 0, 0, 0], nu: 0, namen: ["ma", "di", "wo", "do", "vr", "za", "zo"] }, { getal: 12, aantal: 12, laat: 3 }, { getal: 9, reeks: Array(12).fill(3), nu: 4 }], post: [{ reeks: Array(24).fill(0), uur: 0, breed: 360 }, { reeks: Array(24).fill(40), uur: 23, breed: 700 }] };
  const lijst = { dag: tekening.DAG, cijfers: tekening.CIJFERS, post: tekening.POST } as Record<string, Record<string, (g: unknown) => string>>;
  for (const [soort, vormen] of Object.entries(VORMEN)) {
    assert.deepEqual(Object.keys(lijst[soort]).sort(), [...vormen].sort(), soort);
    for (const vorm of vormen) for (const g of soorten[soort as keyof typeof soorten]) { const uit = lijst[soort][vorm](g); assert.equal(typeof uit, "string"); assert.doesNotMatch(uit, /NaN|undefined|Infinity/, `${soort} ${vorm} ${JSON.stringify(g).slice(0, 80)}`); }
  }
});
