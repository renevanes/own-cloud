/** De opbouw van schermen (src/stijlen/pakket.ts, web/stukken): een stijl noemt alleen stukken die er zijn, en de lucht boven je dag is altijd te lezen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { opbouwFout, SCHERMEN, STUKKEN } from "../src/stijlen/pakket.js";

const lucht = await import("../web/shared/lucht.js" as string), { contrast } = await import("../web/shared/stijl.js" as string), { duur } = await import("../web/shared/duur.js" as string), { gaten, nuVan, plekVan, reikwijdte } = await import("../web/shared/nu.js" as string);

test("de lijst met stukken op de server is dezelfde als wat er in web/stukken staat", () => {
  const echt: Record<string, string[]> = {};
  for (const f of fs.readdirSync("web/stukken").filter((x) => x.endsWith(".js"))) {
    const tekst = fs.readFileSync(`web/stukken/${f}`, "utf8"), schermen = /scherm: \[([^\]]+)\]/.exec(tekst)?.[1].split(",").map((s) => JSON.parse(s)) as string[]; assert.ok(schermen?.length, `${f} zegt op welk scherm het past`);
    for (const s of schermen) (echt[s] ??= []).push(f.replace(".js", ""));
  }
  assert.deepEqual(Object.fromEntries(Object.entries(echt).map(([k, v]) => [k, v.sort()]).sort()), Object.fromEntries(Object.entries(STUKKEN).map(([k, v]) => [k, [...v].sort()]).sort()));
  const web = /export const SCHERMEN = \{([^}]+)\}/.exec(fs.readFileSync("web/features/opbouw.js", "utf8"))![1]; assert.deepEqual([...web.matchAll(/(\w+):/g)].map((m) => m[1]), [...SCHERMEN]);
});

test("een opbouw mag veel, maar niets wat er niet is of er twee keer staat", () => {
  const dag = (telefoon: unknown, computer: unknown = [{ breed: 1, stukken: ["wacht"] }]) => ({ vandaag: { telefoon, computer } });
  for (const goed of [dag(["lucht", ["week", "tijdlijn"], { la: ["wacht", "rest"] }]), dag(["rest"]), { mail: { naast: ["week", "tijdlijn"] } }, { bericht: { onder: ["antwoord"] } }, { balk: { telefoon: "plus" } }, { balk: { computer: "breed" } }, dag([{ rol: ["straks", { naast: ["postgetal", "takengetal"] }, ["later"], "rest"] }]), { vandaag: { ...dag(["zin"]).vandaag, titel: "datum" } }, { mail: { boven: ["eerst"] } }, { balk: { telefoon: "zoek", computer: "boven" } }, { achter: "licht" }]) assert.equal(opbouwFout(goed), null, JSON.stringify(goed));
  for (const mis of [null, [], {}, "lucht", { zolder: {} }, dag([]), dag(["zolder"]), dag(["antwoord"]), dag(["week", "week"]), dag(["week", { la: ["week"] }]), dag([{ la: ["wacht"], hoog: 3 }]), dag(["lucht"], []), dag(["lucht"], [{ breed: 0, stukken: ["week"] }]), dag(["lucht"], [{ breed: 1, stukken: ["week"] }, { breed: 1, stukken: ["week"] }]),
    { vandaag: { telefoon: ["lucht"] } }, { mail: { naast: ["wacht"] } }, { mail: { onder: ["week"] } }, { bericht: { onder: [] } }, { balk: { telefoon: "breed" } }, { balk: { kleur: "#fff" } }, dag([{ rol: ["straks"], la: ["rest"] }]), dag([{ kast: ["straks"] }]), dag([{ naast: ["straks", { rol: ["straks"] }] }]), dag([{ rol: [{ naast: [{ rol: [{ naast: ["straks"] }] }] }] }]), { vandaag: { ...dag(["zin"]).vandaag, titel: "raam" } }, { mail: {} }, { mail: { boven: ["week"] } }, { mail: { naast: ["eerst"] } }, { achter: "donker" }]) assert.ok(opbouwFout(mis), JSON.stringify(mis));
});

test("de lucht volgt de zon: hoog om twaalf uur, 's zomers langer licht, en ver weg op zijn eigen tijd", () => {
  const om = (dag: string, uur: number) => Date.parse(`${dag}T00:00:00Z`) + (uur - 1) * 36e5; // in Nederlandse wintertijd
  assert.ok(lucht.zonnestand(om("2026-12-21", 12.7)) > 14 && lucht.zonnestand(om("2026-12-21", 12.7)) < 17); assert.ok(lucht.zonnestand(om("2026-06-21", 12.7)) > 60);
  assert.ok(lucht.zonnestand(om("2026-12-21", 17.5)) < -6 && lucht.zonnestand(om("2026-06-21", 17.5)) > 20); assert.ok(lucht.zonnestand(om("2026-12-21", 12.7), -480) < 0); // aan de andere kant van de wereld is het dan nacht
});

test("wat op de lucht staat is te lezen, elk half uur van het jaar, licht en donker", () => {
  for (let dag = 0; dag < 365; dag += 13) for (let half = 0; half < 48; half++) for (const donker of [false, true]) {
    const ms = Date.UTC(2026, 0, 1 + dag, 0, half * 30), k = lucht.luchtkleuren(ms, { donker }), wat = `${new Date(ms).toISOString()} ${donker ? "donker" : "licht"} ${JSON.stringify(k)}`;
    assert.ok(contrast(k.inkt, k.boven) >= 4.95 && contrast(k.inkt, k.midden) >= 4.95 && contrast(k.inkt, k.onder) >= 4.55, wat); assert.ok(contrast(k.papier, k.inkt) >= 12, wat);
    for (const n of ["boven", "midden"]) assert.ok(contrast(k.inkt, lucht.metWaas(k[n], k.inkt)) >= 4.55, `een knop op de lucht: ${wat}`);
    for (const n of ["boven", "midden", "onder", "zon"]) assert.match(k[n], /^#[0-9a-f]{6}$/, wat); // de balk van de telefoon neemt alleen zo'n kleur
  }
  assert.match(fs.readFileSync("web/shared/opbouw.css", "utf8"), new RegExp(`--op-lucht: color-mix\\(in srgb, var\\(--lucht-inkt\\) ${lucht.WAAS * 100}%`), "de knop zelf heeft hetzelfde waas");
});

test("de boog loopt over de volle breedte en een tijd is gewoon te lezen", () => {
  const b = lucht.boog({ breed: 390, hoog: 80, top: 20, van: 7, tot: 19 }); assert.deepEqual(b.plek(7).map(Math.round), [0, 100]); assert.deepEqual(b.plek(13).map(Math.round), [195, 20]); assert.deepEqual(b.plek(19).map(Math.round), [390, 100]);
  assert.equal(duur(18 * 6e4, true), "18 min"); assert.match(duur(105 * 6e4), /1 uur en 45 minuten/);
});

test("wat er nu telt: waar je in zit, wat er zo komt en waar je vrij bent", () => {
  const begin = new Date(2026, 11, 29).getTime(), om = (uur: number, dag = 0) => new Date(2026, 11, 29 + dag, 0, uur * 60).getTime(), afspraak = (title: string, van: number, tot: number, dag = 0) => ({ title, all_day: false, van: om(van, dag), tot: om(tot, dag) });
  const week = [afspraak("start", 8.5, 9.25), afspraak("offerte", 10.5, 11.25), afspraak("lunch", 13, 14), { title: "vrije dag", all_day: true, van: begin, tot: om(24) }, afspraak("directie", 9, 10, 1)], dag = (uur: number, w: unknown[] = week) => ({ begin, nu: om(uur), week: w, grens: (e: { van: number; tot: number }) => [e.van, e.tot] });
  const naam = (e?: { title: string }) => e?.title, om10 = nuVan(dag(10.2)); assert.deepEqual([naam(om10.bezig), naam(om10.eerst), om10.daarna.map(naam), om10.morgen.map(naam), om10.geweest], [undefined, "offerte", ["lunch"], ["directie"], 1]);
  const erin = nuVan(dag(10.7)); assert.deepEqual([naam(erin.bezig), naam(erin.eerst), erin.daarna.map(naam)], ["offerte", "offerte", ["lunch"]]); assert.deepEqual([naam(nuVan(dag(20)).eerst), nuVan(dag(20)).straks.length], ["directie", 0]);
  const uren = (g: number[][]) => g.map((x) => x.map((ms) => (ms - begin) / 36e5)); assert.deepEqual(uren(gaten(dag(10.2))), [[11.25, 13], [14, 18]]); assert.deepEqual(uren(gaten(dag(3, []))), [[8, 18]]); assert.deepEqual(gaten(dag(17.8, [])), []); // na zes uur heet het geen werkdag meer
  assert.deepEqual([reikwijdte(dag(10)).van, reikwijdte(dag(10)).tot], [8, 18]); assert.deepEqual([reikwijdte(dag(10, [afspraak("vlucht", 5.5, 7), afspraak("diner", 19, 22.5)])).van, reikwijdte(dag(10, [afspraak("diner", 19, 22.5)])).tot], [5, 23]);
  assert.equal(plekVan({ location: "Vergaderkamer 2" }), null); assert.equal(plekVan({}), null); assert.match(plekVan({ location: "Handelskade 12, Utrecht" }).adres, /^https:\/\/www\.openstreetmap\.org\/search\?query=Handelskade%2012%2C%20Utrecht$/); assert.deepEqual(plekVan({ location: "Gesprek: https://meet.example.nl/abc" }), { gesprek: true, adres: "https://meet.example.nl/abc" });
});
