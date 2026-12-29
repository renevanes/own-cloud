/** "Hangt samen met" onder de schermen van Instellingen: elke relatie wijst naar een scherm dat er is, en de stand die erbij staat is er alleen voor wie hem mag zien. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plek } from "../src/zekerheid/plekken.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verband-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "verband.test", MAIL_FROM: "rene@verband.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { plekkenStraks } = await import("../src/zekerheid/straks.js");

interface Regel { sec?: string; naar?: string }
interface Verband { sec: string; kant: string; zin: string }
const web = (f: string) => import(new URL(`../web/shared/${f}`, import.meta.url).href);
const { MENU } = await web("menu.js") as { MENU: Record<string, { regels: Regel[] }> };
const { schermVan } = await web("binnen.js") as { schermVan: (sec: string) => string };
const { BEPAALT, VOLGT, ERBIJ, verbandVan } = await web("verband.js") as { BEPAALT: string[][]; VOLGT: string[][]; ERBIJ: string[][]; verbandVan: (scherm: string) => Verband[] };
const alle = Object.values(MENU).flatMap((m) => m.regels), rijen = [...BEPAALT, ...VOLGT, ...ERBIJ];
const bestaat = (sec: string) => sec === "meer" || sec in MENU || alle.some((r) => r.sec === sec || r.naar === sec);

test("elke relatie gaat over twee schermen die er zijn, en staat er één keer", () => {
  const gezien = new Set<string>();
  for (const [a, b, zin, zelf] of rijen) {
    assert.ok(bestaat(a), `${a} staat niet in menu.js`); assert.ok(bestaat(b), `${b} staat niet in menu.js`);
    assert.notEqual(schermVan(a), schermVan(b), `${a} en ${b} staan al op hetzelfde scherm`);
    const paar = [a, b].sort().join(" en "); assert.ok(!gezien.has(paar), `${paar} staat er twee keer in`); gezien.add(paar);
    assert.match(zin, /^[A-Z].*\.$/, `${paar}: een hele zin`); assert.ok(zin.length <= 110, `${paar}: korter, dit past niet op een telefoon (${zin.length})`);
    assert.doesNotMatch(zin, /\b(hier|dit scherm|hieronder|hierboven)\b/, `${paar}: de zin staat op allebei de schermen, dus noem ze bij hun naam`);
    if (zelf) assert.ok([a, b].includes(zelf), `${paar}: ${zelf} is geen van beide`);
  }
});

test("allebei de schermen laten het zien, elk vanaf zijn eigen kant", () => {
  const van = (scherm: string, sec: string) => verbandVan(scherm).find((x) => x.sec === sec)?.kant;
  assert.equal(van("profiel", "zekerheid"), "naar"); assert.equal(van("profiel", "beoordeling"), "van");
  assert.equal(van("zekerheid", "profiel"), undefined, "Waar alles staat laat je profiel zelf al zien");
  assert.equal(van("zekerheid", "nodes"), "van"); assert.equal(van("noodhulp", "nabestaanden"), "erbij"); assert.equal(van("nabestaanden", "noodhulp"), "erbij");
  // Een lijst met blokken krijgt wat bij zijn blokken hoort: de tweede stap is een blok van Beveiliging.
  assert.equal(schermVan("beveiliging"), "veilig"); assert.equal(van("veilig", "afspraken"), "van"); assert.equal(van("veilig", "offline"), "naar");
  assert.deepEqual(verbandVan("bestaat-niet"), []);
  // Wat op elkaar volgt: op het eerste scherm de volgende stap, op het tweede wat ervoor komt.
  assert.equal(van("importeren", "overzetten"), "daarna"); assert.equal(van("overzetten", "importeren"), "eerst");
  // Een lijst wijst niet naar een scherm dat er al als regel in staat, dat scherm wel naar de lijst.
  assert.equal(van("mailkeuzes", "mailgemak"), undefined); assert.equal(van("mailgemak", "mailgedrag"), "van");
});

test("elk scherm met keuzes hangt ergens mee samen, en wat op elkaar volgt loopt nooit rond", () => {
  // Hier valt niets te koppelen: alleen een teller aan of uit, of een lijst met wegen naar een nieuwe cloud.
  const LOS = ["cijfers", "nieuw"], schermen = new Set(alle.flatMap((r) => (r.sec && !(r.sec in MENU) ? [schermVan(r.sec)] : [])));
  // In een lijst met blokken staan de schermen die erbij horen al als regel.
  const alleen = [...schermen].filter((s) => !(s in MENU) && !LOS.includes(s) && !verbandVan(s).length);
  assert.deepEqual(alleen, [], "zet in web/shared/verband.js waar dit scherm mee samenhangt, of wat de volgende stap is");
  const volgt = (sec: string, langs: string[]): void => { assert.ok(!langs.includes(sec), `loopt rond: ${[...langs, sec].join(" → ")}`); for (const [a, b] of VOLGT) if (a === sec) volgt(b, [...langs, sec]); };
  for (const [a] of VOLGT) volgt(a, []);
});

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { app = await buildApp(); setPassword("vier losse woorden achterelkaar"); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("hoe het nu staat: kort, en wat van de cloud is alleen voor de eigenaar", async () => {
  const nu = async (id?: number, taal = "nl") => { const r = await app.inject({ url: "/api/verband", headers: { authorization: `Bearer ${createToken(id ? { id, sessionGen: 0 } as never : undefined, "test")}`, "accept-language": taal } }); assert.equal(r.statusCode, 200); return new Map(r.json().schermen.map((s: { sec: string; nu: string }) => [s.sec, s.nu])); };
  const ik = await nu(); assert.equal(ik.get("gebruikers"), "Alleen jij"); assert.equal(ik.get("afspraken"), "Nog geen regels"); assert.equal(ik.get("beveiliging"), "Tweede stap uit");
  assert.equal(ik.has("zekerheid"), false, "zonder cluster valt er over servers niets te zeggen");
  for (const [sec, t] of ik) { assert.ok(bestaat(sec as string), `${sec} staat niet in menu.js`); assert.ok((t as string).length <= 30, `${sec}: ${t}`); }
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'kim','Kim','x','active',0,0)").run();
  assert.deepEqual([...(await nu(2)).keys()].filter((s) => !["beveiliging", "thema", "doen", "archief"].includes(s as string)), []);
  assert.match(String(ik.get("doen")), /^(Niets open|1 punt open|\d+ punten open)$/); assert.equal(ik.has("groepen"), false);
  assert.equal((await nu()).get("gebruikers"), "2 mensen"); assert.equal((await nu(undefined, "en")).get("gebruikers"), "2 people");
  assert.equal((await app.inject({ url: "/api/verband" })).statusCode, 401);
});

test("waar alles staat als het advies is doorgevoerd", () => {
  const server = (kind: string, provider: string, stad: string, country: string, nodeId: string | null) => ({ kind, provider, naam: provider, region: stad, stad, country, size: "s", bedrag: 1, nodeId });
  const opslag = (name: string) => ({ name, type: "s3", purpose: "backup", region: "nl-ams", country: "NL" }), svc = { cfg: { stores: [opslag("scaleway-nl-ams"), opslag("scaleway-fr-par")] }, raft: { status: () => ({ leaderId: "n2" }) }, nodes: () => [], storeProgress: new Map() } as never;
  const plan = { servers: [server("data", "hetzner", "Helsinki", "FI", null), server("witness", "scaleway", "Parijs", "FR", null), server("data", "upcloud", "Frankfurt", "DE", "n2")], los: [{ naam: "scaleway-fr-par" }], weer: [{ naam: "oud" }] } as never;
  const s = plekkenStraks(svc, plan, [opslag("oud"), opslag("weg")] as never, true), soort = (x: string) => s.plekken.filter((p: Plek) => p.soort === x);
  assert.deepEqual([s.plekken[0].soort, s.plekken[0].stad], ["hoofd", "Frankfurt"], "wie nu het werk doet, blijft dat doen");
  assert.deepEqual([soort("reserve").length, soort("getuige").length, soort("kopie").length, soort("thuis").length], [1, 1, 2, 1], "één back-up los, één weer mee");
  assert.ok(s.plekken.every((p: Plek) => p.werkt)); assert.equal(s.blijft, "sterk");
  const nieuw = plekkenStraks(svc, { ...(plan as object), servers: [server("data", "hetzner", "Helsinki", "FI", null)], los: [{ naam: "scaleway-fr-par" }, { naam: "scaleway-nl-ams" }], weer: [] } as never, [], false);
  assert.deepEqual(nieuw.plekken.map((p: Plek) => p.soort), ["hoofd"]); assert.equal(nieuw.blijft, "zwak");
});
