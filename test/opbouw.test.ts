/** De opbouw van schermen (src/stijlen/pakket.ts, web/stukken): een stijl noemt alleen stukken die er zijn, en de lucht boven je dag is altijd te lezen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { opbouwFout, SCHERMEN, STUKKEN } from "../src/stijlen/pakket.js";

const lucht = await import("../web/shared/lucht.js" as string), { contrast } = await import("../web/shared/stijl.js" as string), { duur } = await import("../web/shared/duur.js" as string);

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
  for (const goed of [dag(["lucht", ["week", "tijdlijn"], { la: ["wacht", "rest"] }]), dag(["rest"]), { mail: { naast: ["week", "tijdlijn"] } }, { bericht: { onder: ["antwoord"] } }, { balk: { telefoon: "plus" } }, { balk: { computer: "breed" } }]) assert.equal(opbouwFout(goed), null, JSON.stringify(goed));
  for (const mis of [null, [], {}, "lucht", { zolder: {} }, dag([]), dag(["zolder"]), dag(["antwoord"]), dag(["week", "week"]), dag(["week", { la: ["week"] }]), dag([{ la: ["wacht"], hoog: 3 }]), dag(["lucht"], []), dag(["lucht"], [{ breed: 0, stukken: ["week"] }]), dag(["lucht"], [{ breed: 1, stukken: ["week"] }, { breed: 1, stukken: ["week"] }]),
    { vandaag: { telefoon: ["lucht"] } }, { mail: { naast: ["wacht"] } }, { mail: { onder: ["week"] } }, { bericht: { onder: [] } }, { balk: { telefoon: "breed" } }, { balk: { kleur: "#fff" } }]) assert.ok(opbouwFout(mis), JSON.stringify(mis));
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
    for (const n of ["boven", "midden", "onder", "zon"]) assert.match(k[n], /^#[0-9a-f]{6}$/, wat); // de balk van de telefoon neemt alleen zo'n kleur
  }
});

test("de boog loopt over de volle breedte en een tijd is gewoon te lezen", () => {
  const b = lucht.boog({ breed: 390, hoog: 80, top: 20, van: 7, tot: 19 }); assert.deepEqual(b.plek(7).map(Math.round), [0, 100]); assert.deepEqual(b.plek(13).map(Math.round), [195, 20]); assert.deepEqual(b.plek(19).map(Math.round), [390, 100]);
  assert.equal(duur(18 * 6e4, true), "18 min"); assert.match(duur(105 * 6e4), /1 uur en 45 minuten/);
});
